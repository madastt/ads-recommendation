import math
import random
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np

from algorithms import (
    BaseBandit,
    EpsilonGreedyBandit,
    FeatureEncoder,
    LinUCBBandit,
    RandomBandit,
    ThompsonSamplingBandit,
    UCBBandit,
)
from engine import EngineConfigData, SUPPORTED_ALGORITHMS


@dataclass
class SimProfileInput:
    profile_id: str
    label: str
    user_context: str
    traffic_weight: float
    ad_ctr_probs: Dict[str, float]


@dataclass
class RegretPointData:
    step: int
    cumulative_regret: float
    cumulative_ctr: float


@dataclass
class AlgorithmSimOutput:
    algorithm: str
    final_cumulative_regret: float
    total_clicks: int
    overall_ctr: float
    exploration_ratio: float
    optimal_selection_rate: float
    curve: List[RegretPointData] = field(default_factory=list)
    ad_selections: Dict[str, int] = field(default_factory=dict)


def _create_bandit(
    algorithm: str,
    encoder: FeatureEncoder,
    config: EngineConfigData,
    ad_ids: List[str],
    ad_contexts: Dict[str, str],
) -> BaseBandit:
    if algorithm == "random":
        bandit: BaseBandit = RandomBandit()
    elif algorithm == "epsilon_greedy":
        bandit = EpsilonGreedyBandit(epsilon=config.epsilon)
    elif algorithm == "ucb":
        bandit = UCBBandit(c=config.ucb_c)
    elif algorithm == "thompson_sampling":
        bandit = ThompsonSamplingBandit()
    elif algorithm == "linucb":
        bandit = LinUCBBandit(
            encoder=encoder,
            alpha=config.alpha,
            warm_start_weight=config.warm_start_weight,
            use_warm_start=config.use_warm_start,
        )
    else:
        raise ValueError(f"Nieobsługiwany algorytm symulacji: {algorithm}")

    for ad_id in ad_ids:
        bandit.ensure_ad(ad_id, ad_contexts.get(ad_id))

    return bandit


def _build_sample_steps(num_requests: int, sample_points: int) -> set:
    points = max(2, min(sample_points, num_requests))
    if points >= num_requests:
        return set(range(1, num_requests + 1))

    steps = {1, num_requests}
    for i in range(1, points - 1):
        step = int(round(1 + i * (num_requests - 1) / (points - 1)))
        steps.add(max(1, min(num_requests, step)))
    return steps


def run_batch_simulation(
    num_requests: int,
    algorithms: List[str],
    profiles: List[SimProfileInput],
    ad_ids: List[str],
    ad_contexts: Optional[Dict[str, str]] = None,
    config: Optional[EngineConfigData] = None,
    seed: int = 0,
    sample_points: int = 60,
    encoder: Optional[FeatureEncoder] = None,
) -> List[AlgorithmSimOutput]:
    if not ad_ids:
        raise ValueError("Lista ad_ids nie może być pusta.")
    if not profiles:
        raise ValueError("Lista profili użytkowników nie może być pusta.")

    total_steps = max(10, min(int(num_requests), 20000))
    cfg = config or EngineConfigData()
    contexts_map = ad_contexts or {}

    selected_algos = [a.strip().lower() for a in algorithms if a.strip()]
    if not selected_algos:
        selected_algos = list(SUPPORTED_ALGORITHMS)

    invalid = [a for a in selected_algos if a not in SUPPORTED_ALGORITHMS]
    if invalid:
        raise ValueError(f"Nieobsługiwane algorytmy: {', '.join(invalid)}")

    # Znormalizowane wagi ruchu dla profili
    weights = [max(0.0, float(p.traffic_weight)) for p in profiles]
    if sum(weights) <= 0.0:
        weights = [1.0] * len(profiles)

    base_seed = int(seed) if seed and int(seed) > 0 else random.SystemRandom().randint(1, 2**31 - 1)
    stream_rng = random.Random(base_seed)

    # Wspólny strumień syntetycznych zapytań (identyczny dla każdego algorytmu)
    arrivals = stream_rng.choices(range(len(profiles)), weights=weights, k=total_steps)
    click_thresholds = [stream_rng.random() for _ in range(total_steps)]

    # Prekalkulacja prawdopodobieństw CTR oraz optymalnego CTR dla każdego profilu
    profile_probs: List[Dict[str, float]] = []
    profile_best_prob: List[float] = []
    for p in profiles:
        probs = {
            ad_id: max(0.0, min(1.0, float(p.ad_ctr_probs.get(ad_id, 0.0))))
            for ad_id in ad_ids
        }
        profile_probs.append(probs)
        profile_best_prob.append(max(probs.values()))

    sample_steps = _build_sample_steps(total_steps, sample_points if sample_points > 0 else 60)
    encoder = encoder or FeatureEncoder()
    results: List[AlgorithmSimOutput] = []

    for idx, algo in enumerate(selected_algos):
        algo_py_rng = random.Random(base_seed + 1009 * (idx + 1))
        algo_np_rng = np.random.default_rng(base_seed + 2017 * (idx + 1))

        bandit = _create_bandit(algo, encoder, cfg, ad_ids, contexts_map)

        cumulative_regret = 0.0
        total_clicks = 0
        exploration_count = 0
        optimal_count = 0
        selections: Dict[str, int] = {ad_id: 0 for ad_id in ad_ids}
        curve: List[RegretPointData] = []

        for step_idx in range(total_steps):
            step = step_idx + 1
            prof_idx = arrivals[step_idx]
            profile = profiles[prof_idx]
            probs = profile_probs[prof_idx]
            best_prob = profile_best_prob[prof_idx]

            selected_ad, decision_mode, _ = bandit.evaluate(
                user_context=profile.user_context,
                available_ads=ad_ids,
                py_rng=algo_py_rng,
                np_rng=algo_np_rng,
                sample=True,
            )

            selections[selected_ad] = selections.get(selected_ad, 0) + 1
            if decision_mode == "exploration":
                exploration_count += 1

            chosen_prob = probs[selected_ad]
            if math.isclose(chosen_prob, best_prob, abs_tol=1e-9):
                optimal_count += 1

            cumulative_regret += max(0.0, best_prob - chosen_prob)

            clicked = click_thresholds[step_idx] < chosen_prob
            bandit.update(selected_ad, "impression", profile.user_context)
            if clicked:
                total_clicks += 1
                bandit.update(selected_ad, "click", profile.user_context)

            if step in sample_steps:
                curve.append(
                    RegretPointData(
                        step=step,
                        cumulative_regret=round(cumulative_regret, 6),
                        cumulative_ctr=round(total_clicks / step, 6),
                    )
                )

        results.append(
            AlgorithmSimOutput(
                algorithm=algo,
                final_cumulative_regret=round(cumulative_regret, 6),
                total_clicks=total_clicks,
                overall_ctr=round(total_clicks / total_steps, 6),
                exploration_ratio=round(exploration_count / total_steps, 6),
                optimal_selection_rate=round(optimal_count / total_steps, 6),
                curve=curve,
                ad_selections=selections,
            )
        )

    return results
