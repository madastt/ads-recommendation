import threading
import time
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from algorithms import (
    AdEvaluation,
    BaseBandit,
    EpsilonGreedyBandit,
    FeatureEncoder,
    LinUCBBandit,
    RandomBandit,
    ThompsonSamplingBandit,
    UCBBandit,
)

SUPPORTED_ALGORITHMS = (
    "linucb",
    "ucb",
    "thompson_sampling",
    "epsilon_greedy",
    "random",
)


@dataclass
class EngineConfigData:
    algorithm: str = "linucb"
    alpha: float = 0.5
    epsilon: float = 0.1
    ucb_c: float = 1.0
    warm_start_weight: float = 0.2
    use_warm_start: bool = True


@dataclass
class DecisionResult:
    selected_ad_id: str
    algorithm: str
    decision_mode: str
    compute_time_ms: float
    candidate_scores: List[AdEvaluation]
    context_vector: List[Tuple[str, float]]


@dataclass
class ModelStateResult:
    active_algorithm: str
    config: EngineConfigData
    total_decisions: int
    exploration_count: int
    exploitation_count: int
    exploration_ratio: float
    context_vector: List[Tuple[str, float]]
    ad_states: List[AdEvaluation]


class MabManager:
    def __init__(
        self,
        algorithm: str = "linucb",
        alpha: float = 0.5,
        epsilon: float = 0.1,
        ucb_c: float = 1.0,
        warm_start_weight: float = 0.2,
        use_warm_start: bool = True,
    ):
        self.encoder = FeatureEncoder()
        self.config = EngineConfigData(
            algorithm=algorithm if algorithm in SUPPORTED_ALGORITHMS else "linucb",
            alpha=max(0.0, float(alpha)),
            epsilon=max(0.0, min(1.0, float(epsilon))),
            ucb_c=max(0.0, float(ucb_c)),
            warm_start_weight=max(0.0, float(warm_start_weight)),
            use_warm_start=bool(use_warm_start),
        )

        self.bandits: Dict[str, BaseBandit] = {
            "linucb": LinUCBBandit(
                encoder=self.encoder,
                alpha=self.config.alpha,
                warm_start_weight=self.config.warm_start_weight,
                use_warm_start=self.config.use_warm_start,
            ),
            "ucb": UCBBandit(c=self.config.ucb_c),
            "thompson_sampling": ThompsonSamplingBandit(),
            "epsilon_greedy": EpsilonGreedyBandit(epsilon=self.config.epsilon),
            "random": RandomBandit(),
        }

        self.ad_contexts: Dict[str, str] = {}
        self.total_decisions: int = 0
        self.exploration_count: int = 0
        self.exploitation_count: int = 0
        self.lock = threading.Lock()

    def _active_bandit(self) -> BaseBandit:
        return self.bandits[self.config.algorithm]

    def get_config(self) -> EngineConfigData:
        with self.lock:
            return EngineConfigData(
                algorithm=self.config.algorithm,
                alpha=self.config.alpha,
                epsilon=self.config.epsilon,
                ucb_c=self.config.ucb_c,
                warm_start_weight=self.config.warm_start_weight,
                use_warm_start=self.config.use_warm_start,
            )

    def update_config(
        self,
        algorithm: Optional[str] = None,
        alpha: Optional[float] = None,
        epsilon: Optional[float] = None,
        ucb_c: Optional[float] = None,
        warm_start_weight: Optional[float] = None,
        use_warm_start: Optional[bool] = None,
    ) -> EngineConfigData:
        with self.lock:
            if algorithm:
                algo_norm = algorithm.strip().lower()
                if algo_norm not in SUPPORTED_ALGORITHMS:
                    raise ValueError(
                        f"Nieobsługiwany algorytm '{algorithm}'. "
                        f"Dostępne: {', '.join(SUPPORTED_ALGORITHMS)}"
                    )
                self.config.algorithm = algo_norm

            if alpha is not None and alpha >= 0.0:
                self.config.alpha = float(alpha)
                linucb: LinUCBBandit = self.bandits["linucb"]  # type: ignore[assignment]
                linucb.alpha = self.config.alpha

            if epsilon is not None and 0.0 <= epsilon <= 1.0:
                self.config.epsilon = float(epsilon)
                eg: EpsilonGreedyBandit = self.bandits["epsilon_greedy"]  # type: ignore[assignment]
                eg.epsilon = self.config.epsilon

            if ucb_c is not None and ucb_c >= 0.0:
                self.config.ucb_c = float(ucb_c)
                ucb: UCBBandit = self.bandits["ucb"]  # type: ignore[assignment]
                ucb.c = self.config.ucb_c

            if warm_start_weight is not None and warm_start_weight >= 0.0:
                self.config.warm_start_weight = float(warm_start_weight)
                linucb = self.bandits["linucb"]  # type: ignore[assignment]
                linucb.warm_start_weight = self.config.warm_start_weight

            if use_warm_start is not None:
                self.config.use_warm_start = bool(use_warm_start)
                linucb = self.bandits["linucb"]  # type: ignore[assignment]
                linucb.use_warm_start = self.config.use_warm_start

            print(
                f"[MAB] Zaktualizowano konfigurację: algorytm={self.config.algorithm}, "
                f"alpha={self.config.alpha}, epsilon={self.config.epsilon}, "
                f"ucb_c={self.config.ucb_c}, warm_start={self.config.use_warm_start} "
                f"(w={self.config.warm_start_weight})"
            )

            return EngineConfigData(
                algorithm=self.config.algorithm,
                alpha=self.config.alpha,
                epsilon=self.config.epsilon,
                ucb_c=self.config.ucb_c,
                warm_start_weight=self.config.warm_start_weight,
                use_warm_start=self.config.use_warm_start,
            )

    def choose_ad(
        self,
        campaign_id: str,
        user_context: str,
        available_ads: List[str],
    ) -> DecisionResult:
        start_time = time.perf_counter()
        context_vec = self.encoder.named_vector(user_context, include_bias=True)

        if not available_ads:
            return DecisionResult(
                selected_ad_id="",
                algorithm=self.config.algorithm,
                decision_mode="exploration",
                compute_time_ms=0.0,
                candidate_scores=[],
                context_vector=context_vec,
            )

        with self.lock:
            bandit = self._active_bandit()
            for ad_id in available_ads:
                ad_ctx = self.ad_contexts.get(ad_id)
                for b in self.bandits.values():
                    b.ensure_ad(ad_id, ad_ctx)

            selected_ad, decision_mode, evaluations = bandit.evaluate(
                user_context=user_context,
                available_ads=available_ads,
                sample=True,
            )

            self.total_decisions += 1
            if decision_mode == "exploration":
                self.exploration_count += 1
            else:
                self.exploitation_count += 1

            elapsed_ms = (time.perf_counter() - start_time) * 1000.0
            algo_name = self.config.algorithm

        print(
            f"[{campaign_id}] {algo_name}: Wybrano {selected_ad[:8]}... "
            f"(tryb={decision_mode}, czas={elapsed_ms:.3f} ms)"
        )

        return DecisionResult(
            selected_ad_id=selected_ad,
            algorithm=algo_name,
            decision_mode=decision_mode,
            compute_time_ms=elapsed_ms,
            candidate_scores=evaluations,
            context_vector=context_vec,
        )

    def update_stats(self, ad_id: str, event_type: str, user_context: str = "") -> None:
        if event_type not in ("impression", "click"):
            return

        with self.lock:
            ad_ctx = self.ad_contexts.get(ad_id)
            updated = False
            for bandit in self.bandits.values():
                bandit.ensure_ad(ad_id, ad_ctx)
                if bandit.update(ad_id, event_type, user_context):
                    updated = True

        if updated:
            print(f"[MAB] Zaktualizowano modele dla reklamy {ad_id[:8]}... ({event_type})")

    def reset_model(
        self,
        keep_warm_start: bool = False,
        ad_contexts: Optional[Dict[str, str]] = None,
    ) -> str:
        with self.lock:
            if ad_contexts:
                self.ad_contexts.update(ad_contexts)

            for bandit in self.bandits.values():
                bandit.reset()

            self.total_decisions = 0
            self.exploration_count = 0
            self.exploitation_count = 0

            if keep_warm_start:
                for ad_id, ad_ctx in self.ad_contexts.items():
                    for bandit in self.bandits.values():
                        bandit.ensure_ad(ad_id, ad_ctx)
                msg = (
                    f"Zresetowano wyuczone wagi z zachowaniem warm-startu "
                    f"({len(self.ad_contexts)} reklam)"
                )
            else:
                linucb: LinUCBBandit = self.bandits["linucb"]  # type: ignore[assignment]
                linucb.warm_started_ads.update(self.ad_contexts.keys())
                for ad_id in self.ad_contexts.keys():
                    for bandit in self.bandits.values():
                        bandit.ensure_ad(ad_id, None)
                msg = "Zresetowano wagi wszystkich modeli do stanu zimnego startu (cold start)"

            print(f"[MAB] {msg}")
            return msg

    def get_model_state(
        self,
        campaign_id: str,
        user_context: str,
        available_ads: List[str],
    ) -> ModelStateResult:
        context_vec = self.encoder.named_vector(user_context, include_bias=True)

        with self.lock:
            bandit = self._active_bandit()
            ad_list = list(available_ads) if available_ads else list(bandit.impressions.keys())

            for ad_id in ad_list:
                ad_ctx = self.ad_contexts.get(ad_id)
                bandit.ensure_ad(ad_id, ad_ctx)

            _, _, evaluations = bandit.evaluate(
                user_context=user_context,
                available_ads=ad_list,
                sample=False,
            )

            exploration_ratio = (
                self.exploration_count / self.total_decisions
                if self.total_decisions > 0
                else 0.0
            )

            cfg = EngineConfigData(
                algorithm=self.config.algorithm,
                alpha=self.config.alpha,
                epsilon=self.config.epsilon,
                ucb_c=self.config.ucb_c,
                warm_start_weight=self.config.warm_start_weight,
                use_warm_start=self.config.use_warm_start,
            )

            return ModelStateResult(
                active_algorithm=self.config.algorithm,
                config=cfg,
                total_decisions=self.total_decisions,
                exploration_count=self.exploration_count,
                exploitation_count=self.exploitation_count,
                exploration_ratio=exploration_ratio,
                context_vector=context_vec,
                ad_states=evaluations,
            )

    def hydrate(
        self,
        ad_contexts_map: Optional[Dict[str, str]] = None,
        historical_events: Optional[List[Dict[str, str]]] = None,
        replace_all: bool = False,
        feature_schema: Optional[Tuple[List[str], List[str], List[str]]] = None,
    ) -> None:
        if ad_contexts_map is None:
            ad_contexts_map = {}

        if historical_events is None:
            historical_events = []

        with self.lock:
            if feature_schema is not None:
                age_groups, devices, interests = feature_schema
                if age_groups or devices or interests:
                    self.encoder = FeatureEncoder(
                        age_groups=age_groups if age_groups else self.encoder.age_groups,
                        devices=devices if devices else self.encoder.devices,
                        interests=interests if interests else self.encoder.interests,
                    )
                    linucb: LinUCBBandit = self.bandits["linucb"]  # type: ignore[assignment]
                    linucb.encoder = self.encoder
                    replace_all = True

            if replace_all:
                self.ad_contexts.clear()
                for bandit in self.bandits.values():
                    bandit.reset()
                self.total_decisions = 0
                self.exploration_count = 0
                self.exploitation_count = 0

            for ad_id, ad_context in ad_contexts_map.items():
                self.ad_contexts[ad_id] = ad_context
                for bandit in self.bandits.values():
                    bandit.ensure_ad(ad_id, ad_context)

            restored_events = 0
            for event in historical_events:
                ad_id = event.get("ad_id")
                event_type = event.get("event_type")
                user_context = event.get("user_context") or "{}"

                if not ad_id or event_type not in ("impression", "click"):
                    continue

                ad_ctx = self.ad_contexts.get(ad_id) or ad_contexts_map.get(ad_id)
                updated_any = False
                for bandit in self.bandits.values():
                    bandit.ensure_ad(ad_id, ad_ctx)
                    if bandit.update(ad_id, event_type, user_context):
                        updated_any = True

                if updated_any:
                    restored_events += 1

            print(
                f"[MAB] Synchronizacja zakończona. "
                f"Reklamy: {len(self.ad_contexts)}, "
                f"odtworzone zdarzenia: {restored_events}"
            )


# Zachowanie aliasu dla kompatybilności wstecznej
LinUCBEngine = MabManager
