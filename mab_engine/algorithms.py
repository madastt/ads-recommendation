import json
import math
import random
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np


DEFAULT_AGE_GROUPS = ["18-25", "26-35", "36-50", "50+"]
DEFAULT_DEVICES = ["desktop", "mobile", "tablet"]
DEFAULT_INTERESTS = [
    "electronics",
    "gaming",
    "fashion",
    "books",
    "sport",
]


@dataclass
class AdEvaluation:
    ad_id: str
    expected_reward: float
    uncertainty: float
    total_score: float
    impressions: int
    clicks: int
    empirical_ctr: float
    alpha_param: float = 0.0
    beta_param: float = 0.0
    selected: bool = False


class FeatureEncoder:
    def __init__(
        self,
        age_groups: Optional[List[str]] = None,
        devices: Optional[List[str]] = None,
        interests: Optional[List[str]] = None,
    ):
        self.age_groups = list(age_groups) if age_groups is not None else list(DEFAULT_AGE_GROUPS)
        self.devices = list(devices) if devices is not None else list(DEFAULT_DEVICES)
        self.interests = list(interests) if interests is not None else list(DEFAULT_INTERESTS)
        self.d = 1 + len(self.age_groups) + len(self.devices) + len(self.interests)

    def feature_names(self) -> List[str]:
        names = ["bias"]
        names.extend(f"age:{val}" for val in self.age_groups)
        names.extend(f"device:{val}" for val in self.devices)
        names.extend(f"interest:{val}" for val in self.interests)
        return names

    def encode(self, context_str, include_bias: bool = True) -> np.ndarray:
        vec = np.zeros(self.d, dtype=np.float64)
        if include_bias:
            vec[0] = 1.0

        if not context_str:
            return vec.reshape((self.d, 1))

        try:
            data = json.loads(context_str) if isinstance(context_str, str) else context_str
        except (json.JSONDecodeError, TypeError):
            return vec.reshape((self.d, 1))

        if not isinstance(data, dict):
            return vec.reshape((self.d, 1))

        offset = 1

        age_val = data.get("age_group") or data.get("age") or data.get("target_age")
        if isinstance(age_val, str):
            age_val = [age_val]
        if isinstance(age_val, list):
            for i, age_group in enumerate(self.age_groups):
                if age_group in age_val:
                    vec[offset + i] = 1.0
        offset += len(self.age_groups)

        device_val = data.get("device") or data.get("user_device")
        if isinstance(device_val, str):
            device_val = [device_val]
        if isinstance(device_val, list):
            for i, dev in enumerate(self.devices):
                if dev in device_val:
                    vec[offset + i] = 1.0
        offset += len(self.devices)

        interests_val = data.get("interests") or data.get("user_interests") or []
        if isinstance(interests_val, str):
            interests_val = [interests_val]
        if isinstance(interests_val, list):
            for i, interest in enumerate(self.interests):
                if interest in interests_val:
                    vec[offset + i] = 1.0

        return vec.reshape((self.d, 1))

    def named_vector(self, context_str, include_bias: bool = True) -> List[Tuple[str, float]]:
        vec = self.encode(context_str, include_bias=include_bias).flatten()
        return list(zip(self.feature_names(), [float(v) for v in vec]))


class BaseBandit:
    name: str = "base"

    def __init__(self):
        self.impressions: Dict[str, int] = {}
        self.clicks: Dict[str, int] = {}

    def ensure_ad(self, ad_id: str, ad_context_json: Optional[str] = None) -> None:
        if ad_id not in self.impressions:
            self.impressions[ad_id] = 0
            self.clicks[ad_id] = 0

    def _empirical_ctr(self, ad_id: str) -> float:
        imp = self.impressions.get(ad_id, 0)
        if imp <= 0:
            return 0.0
        return min(1.0, self.clicks.get(ad_id, 0) / imp)

    def update(self, ad_id: str, event_type: str, user_context: str = "") -> bool:
        self.ensure_ad(ad_id)
        if event_type == "impression":
            self.impressions[ad_id] += 1
            return True
        if event_type == "click":
            self.clicks[ad_id] += 1
            return True
        return False

    def reset(self) -> None:
        self.impressions.clear()
        self.clicks.clear()

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        raise NotImplementedError


class RandomBandit(BaseBandit):
    name = "random"

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        if not available_ads:
            return "", "exploration", []

        rng = py_rng or random
        uniform_score = 1.0 / len(available_ads)
        evaluations: List[AdEvaluation] = []

        for ad_id in available_ads:
            self.ensure_ad(ad_id)
            imp = self.impressions[ad_id]
            clk = self.clicks[ad_id]
            ctr = self._empirical_ctr(ad_id)
            evaluations.append(
                AdEvaluation(
                    ad_id=ad_id,
                    expected_reward=ctr,
                    uncertainty=0.0,
                    total_score=uniform_score,
                    impressions=imp,
                    clicks=clk,
                    empirical_ctr=ctr,
                )
            )

        selected_ad = rng.choice(available_ads) if sample else available_ads[0]
        for ev in evaluations:
            ev.selected = ev.ad_id == selected_ad

        return selected_ad, "exploration", evaluations


class EpsilonGreedyBandit(BaseBandit):
    name = "epsilon_greedy"

    def __init__(self, epsilon: float = 0.1):
        super().__init__()
        self.epsilon = max(0.0, min(1.0, float(epsilon)))

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        if not available_ads:
            return "", "exploration", []

        rng = py_rng or random
        evaluations: List[AdEvaluation] = []
        max_q = -float("inf")
        greedy_ads: List[str] = []

        for ad_id in available_ads:
            self.ensure_ad(ad_id)
            imp = self.impressions[ad_id]
            clk = self.clicks[ad_id]
            q_val = self._empirical_ctr(ad_id)

            evaluations.append(
                AdEvaluation(
                    ad_id=ad_id,
                    expected_reward=q_val,
                    uncertainty=0.0,
                    total_score=q_val,
                    impressions=imp,
                    clicks=clk,
                    empirical_ctr=q_val,
                )
            )

            if math.isclose(q_val, max_q, rel_tol=1e-7, abs_tol=1e-9):
                greedy_ads.append(ad_id)
            elif q_val > max_q:
                max_q = q_val
                greedy_ads = [ad_id]

        all_unvisited = all(self.impressions[a] == 0 for a in available_ads)

        if sample and rng.random() < self.epsilon:
            selected_ad = rng.choice(available_ads)
            decision_mode = "exploration"
        else:
            selected_ad = rng.choice(greedy_ads) if sample else greedy_ads[0]
            decision_mode = "exploration" if all_unvisited else "exploitation"

        for ev in evaluations:
            ev.selected = ev.ad_id == selected_ad

        return selected_ad, decision_mode, evaluations


class UCBBandit(BaseBandit):
    name = "ucb"

    def __init__(self, c: float = 1.0):
        super().__init__()
        self.c = max(0.0, float(c))

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        if not available_ads:
            return "", "exploration", []

        rng = py_rng or random
        for ad_id in available_ads:
            self.ensure_ad(ad_id)

        total_t = sum(self.impressions[a] for a in available_ads)
        log_t = math.log(max(total_t, 2))
        unvisited_ads = [a for a in available_ads if self.impressions[a] == 0]

        evaluations: List[AdEvaluation] = []
        max_score = -float("inf")
        best_ads: List[str] = []
        max_expected = -float("inf")
        greedy_ads: List[str] = []

        for ad_id in available_ads:
            imp = self.impressions[ad_id]
            clk = self.clicks[ad_id]
            q_val = self._empirical_ctr(ad_id)

            if imp == 0:
                bonus = self.c * math.sqrt(log_t) if self.c > 0 else 0.0
                score = q_val + bonus
            else:
                bonus = self.c * math.sqrt(log_t / imp)
                score = q_val + bonus

            evaluations.append(
                AdEvaluation(
                    ad_id=ad_id,
                    expected_reward=q_val,
                    uncertainty=bonus,
                    total_score=score,
                    impressions=imp,
                    clicks=clk,
                    empirical_ctr=q_val,
                )
            )

            if math.isclose(q_val, max_expected, rel_tol=1e-7, abs_tol=1e-9):
                greedy_ads.append(ad_id)
            elif q_val > max_expected:
                max_expected = q_val
                greedy_ads = [ad_id]

            if math.isclose(score, max_score, rel_tol=1e-7, abs_tol=1e-9):
                best_ads.append(ad_id)
            elif score > max_score:
                max_score = score
                best_ads = [ad_id]

        if unvisited_ads:
            selected_ad = rng.choice(unvisited_ads) if sample else unvisited_ads[0]
            decision_mode = "exploration"
        else:
            selected_ad = rng.choice(best_ads) if sample else best_ads[0]
            decision_mode = "exploitation" if selected_ad in greedy_ads else "exploration"

        for ev in evaluations:
            ev.selected = ev.ad_id == selected_ad

        return selected_ad, decision_mode, evaluations


class ThompsonSamplingBandit(BaseBandit):
    name = "thompson_sampling"

    def __init__(self, prior_alpha: float = 1.0, prior_beta: float = 1.0):
        super().__init__()
        self.prior_alpha = max(0.01, float(prior_alpha))
        self.prior_beta = max(0.01, float(prior_beta))

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        if not available_ads:
            return "", "exploration", []

        rng = py_rng or random
        evaluations: List[AdEvaluation] = []
        max_score = -float("inf")
        best_ads: List[str] = []
        max_mean = -float("inf")
        greedy_ads: List[str] = []

        for ad_id in available_ads:
            self.ensure_ad(ad_id)
            imp = self.impressions[ad_id]
            clk = self.clicks[ad_id]
            successes = clk
            failures = max(0, imp - clk)

            alpha_a = self.prior_alpha + successes
            beta_a = self.prior_beta + failures

            total_ab = alpha_a + beta_a
            mean = alpha_a / total_ab
            variance = (alpha_a * beta_a) / ((total_ab ** 2) * (total_ab + 1.0))
            ci_half_width = 1.96 * math.sqrt(max(0.0, variance))

            if sample:
                if np_rng is not None:
                    score = float(np_rng.beta(alpha_a, beta_a))
                else:
                    score = float(np.random.beta(alpha_a, beta_a))
            else:
                score = mean

            evaluations.append(
                AdEvaluation(
                    ad_id=ad_id,
                    expected_reward=mean,
                    uncertainty=ci_half_width,
                    total_score=score,
                    impressions=imp,
                    clicks=clk,
                    empirical_ctr=self._empirical_ctr(ad_id),
                    alpha_param=alpha_a,
                    beta_param=beta_a,
                )
            )

            if math.isclose(mean, max_mean, rel_tol=1e-7, abs_tol=1e-9):
                greedy_ads.append(ad_id)
            elif mean > max_mean:
                max_mean = mean
                greedy_ads = [ad_id]

            if math.isclose(score, max_score, rel_tol=1e-7, abs_tol=1e-9):
                best_ads.append(ad_id)
            elif score > max_score:
                max_score = score
                best_ads = [ad_id]

        selected_ad = rng.choice(best_ads) if sample else best_ads[0]
        all_unvisited = all(self.impressions[a] == 0 for a in available_ads)
        if all_unvisited or self.impressions[selected_ad] == 0:
            decision_mode = "exploration"
        elif selected_ad in greedy_ads:
            decision_mode = "exploitation"
        else:
            decision_mode = "exploration"

        for ev in evaluations:
            ev.selected = ev.ad_id == selected_ad

        return selected_ad, decision_mode, evaluations


class LinUCBBandit(BaseBandit):
    name = "linucb"

    def __init__(
        self,
        encoder: FeatureEncoder,
        alpha: float = 0.5,
        warm_start_weight: float = 0.2,
        use_warm_start: bool = True,
    ):
        super().__init__()
        self.encoder = encoder
        self.alpha = max(0.0, float(alpha))
        self.warm_start_weight = max(0.0, float(warm_start_weight))
        self.use_warm_start = bool(use_warm_start)

        self.A: Dict[str, np.ndarray] = {}
        self.b: Dict[str, np.ndarray] = {}
        self.warm_started_ads = set()

    def ensure_ad(self, ad_id: str, ad_context_json: Optional[str] = None) -> None:
        super().ensure_ad(ad_id, ad_context_json)
        if ad_id not in self.A:
            self.A[ad_id] = np.identity(self.encoder.d, dtype=np.float64)
            self.b[ad_id] = np.zeros((self.encoder.d, 1), dtype=np.float64)

        if (
            self.use_warm_start
            and self.warm_start_weight > 0.0
            and ad_context_json
            and ad_id not in self.warm_started_ads
        ):
            self._apply_warm_start(ad_id, ad_context_json)
            self.warm_started_ads.add(ad_id)

    def _apply_warm_start(self, ad_id: str, ad_context_json: str) -> None:
        x_init = self.encoder.encode(ad_context_json, include_bias=False)
        self.b[ad_id] += self.warm_start_weight * x_init

    def update(self, ad_id: str, event_type: str, user_context: str = "") -> bool:
        self.ensure_ad(ad_id)
        x_t = self.encoder.encode(user_context, include_bias=True)

        if event_type == "impression":
            self.impressions[ad_id] += 1
            self.A[ad_id] += np.dot(x_t, x_t.T)
            return True

        if event_type == "click":
            self.clicks[ad_id] += 1
            self.b[ad_id] += x_t
            return True

        return False

    def reset(self) -> None:
        super().reset()
        self.A.clear()
        self.b.clear()
        self.warm_started_ads.clear()

    def evaluate(
        self,
        user_context: str,
        available_ads: List[str],
        py_rng: Optional[random.Random] = None,
        np_rng: Optional[np.random.Generator] = None,
        sample: bool = True,
    ) -> Tuple[str, str, List[AdEvaluation]]:
        if not available_ads:
            return "", "exploration", []

        rng = py_rng or random
        x_t = self.encoder.encode(user_context, include_bias=True)

        evaluations: List[AdEvaluation] = []
        max_ucb = -float("inf")
        best_ads: List[str] = []
        max_expected = -float("inf")
        greedy_ads: List[str] = []

        for ad_id in available_ads:
            self.ensure_ad(ad_id)
            A_a = self.A[ad_id]
            b_a = self.b[ad_id]

            theta_a = np.linalg.solve(A_a, b_a)
            A_inv_x = np.linalg.solve(A_a, x_t)

            expected_reward = float(np.dot(theta_a.T, x_t)[0, 0])
            quad = max(0.0, float(np.dot(x_t.T, A_inv_x)[0, 0]))
            uncertainty = self.alpha * math.sqrt(quad)
            ucb_score = expected_reward + uncertainty

            evaluations.append(
                AdEvaluation(
                    ad_id=ad_id,
                    expected_reward=expected_reward,
                    uncertainty=uncertainty,
                    total_score=ucb_score,
                    impressions=self.impressions[ad_id],
                    clicks=self.clicks[ad_id],
                    empirical_ctr=self._empirical_ctr(ad_id),
                )
            )

            if math.isclose(expected_reward, max_expected, rel_tol=1e-7, abs_tol=1e-9):
                greedy_ads.append(ad_id)
            elif expected_reward > max_expected:
                max_expected = expected_reward
                greedy_ads = [ad_id]

            if math.isclose(ucb_score, max_ucb, rel_tol=1e-7, abs_tol=1e-9):
                best_ads.append(ad_id)
            elif ucb_score > max_ucb:
                max_ucb = ucb_score
                best_ads = [ad_id]

        selected_ad = rng.choice(best_ads) if sample else best_ads[0]
        all_unvisited = all(self.impressions[a] == 0 for a in available_ads)
        all_equal_expected = len(greedy_ads) == len(available_ads)

        if all_unvisited and all_equal_expected:
            decision_mode = "exploration"
        elif selected_ad in greedy_ads:
            decision_mode = "exploitation"
        else:
            decision_mode = "exploration"

        for ev in evaluations:
            ev.selected = ev.ad_id == selected_ad

        return selected_ad, decision_mode, evaluations
