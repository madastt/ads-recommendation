import json
import unittest

import grpc

from engine import EngineConfigData, MabManager, SUPPORTED_ALGORITHMS
from simulator import SimProfileInput, run_batch_simulation


class TestMabAlgorithmsAndManager(unittest.TestCase):
    def setUp(self):
        self.ads = ["ad-tech", "ad-sport", "ad-books"]
        self.ctx_tech = json.dumps(
            {"age_group": "18-25", "device": "mobile", "interests": ["electronics", "gaming"]}
        )
        self.ctx_books = json.dumps(
            {"age_group": "50+", "device": "desktop", "interests": ["books"]}
        )

    def test_all_supported_algorithms_choose_and_update(self):
        manager = MabManager()
        for algo in SUPPORTED_ALGORITHMS:
            cfg = manager.update_config(algorithm=algo)
            self.assertEqual(cfg.algorithm, algo)

            decision = manager.choose_ad("camp-1", self.ctx_tech, self.ads)
            self.assertIn(decision.selected_ad_id, self.ads)
            self.assertEqual(decision.algorithm, algo)
            self.assertIn(decision.decision_mode, ("exploration", "exploitation"))
            self.assertEqual(len(decision.candidate_scores), len(self.ads))
            self.assertEqual(sum(1 for s in decision.candidate_scores if s.selected), 1)
            self.assertGreater(len(decision.context_vector), 0)

            manager.update_stats(decision.selected_ad_id, "impression", self.ctx_tech)
            manager.update_stats(decision.selected_ad_id, "click", self.ctx_tech)

    def test_invalid_algorithm_raises_value_error(self):
        manager = MabManager()
        with self.assertRaises(ValueError):
            manager.update_config(algorithm="nonexistent_algo")

    def test_linucb_warm_start_and_cold_start_reset(self):
        manager = MabManager(algorithm="linucb", alpha=0.0, warm_start_weight=0.5, use_warm_start=True)
        ad_contexts = {
            "ad-tech": json.dumps({"target_age": ["18-25"], "device": ["mobile"], "interests": ["electronics"]}),
            "ad-books": json.dumps({"target_age": ["50+"], "device": ["desktop"], "interests": ["books"]}),
        }
        manager.hydrate(ad_contexts_map=ad_contexts, historical_events=[], replace_all=True)

        # Dzięki warm-startowi przy alpha=0 LinUCB od razu wybiera reklamę dopasowaną do kontekstu
        d_tech = manager.choose_ad("camp-1", self.ctx_tech, ["ad-tech", "ad-books"])
        self.assertEqual(d_tech.selected_ad_id, "ad-tech")

        d_books = manager.choose_ad("camp-1", self.ctx_books, ["ad-tech", "ad-books"])
        self.assertEqual(d_books.selected_ad_id, "ad-books")

        # Po resecie do cold start (keep_warm_start=False) wszystkie wagi są wyzerowane
        manager.reset_model(keep_warm_start=False)
        state = manager.get_model_state("camp-1", self.ctx_tech, ["ad-tech", "ad-books"])
        self.assertEqual(state.total_decisions, 0)
        for ad_state in state.ad_states:
            self.assertAlmostEqual(ad_state.expected_reward, 0.0, places=6)
            self.assertEqual(ad_state.impressions, 0)

    def test_switching_algorithm_preserves_history(self):
        manager = MabManager(algorithm="linucb")
        for _ in range(20):
            manager.update_stats("ad-tech", "impression", self.ctx_tech)
            manager.update_stats("ad-tech", "click", self.ctx_tech)
            manager.update_stats("ad-books", "impression", self.ctx_tech)

        manager.update_config(algorithm="epsilon_greedy", epsilon=0.0)
        decision = manager.choose_ad("camp-1", self.ctx_tech, ["ad-tech", "ad-books"])
        self.assertEqual(decision.selected_ad_id, "ad-tech")
        self.assertEqual(decision.decision_mode, "exploitation")

        manager.update_config(algorithm="thompson_sampling")
        state = manager.get_model_state("camp-1", self.ctx_tech, ["ad-tech", "ad-books"])
        by_id = {s.ad_id: s for s in state.ad_states}
        self.assertAlmostEqual(by_id["ad-tech"].alpha_param, 21.0)
        self.assertAlmostEqual(by_id["ad-tech"].beta_param, 1.0)
        self.assertAlmostEqual(by_id["ad-books"].alpha_param, 1.0)
        self.assertAlmostEqual(by_id["ad-books"].beta_param, 21.0)

    def test_model_state_does_not_mutate_decision_counters(self):
        manager = MabManager(algorithm="ucb", ucb_c=1.0)
        manager.choose_ad("camp-1", self.ctx_tech, self.ads)
        state_before = manager.get_model_state("camp-1", self.ctx_tech, self.ads)
        state_after = manager.get_model_state("camp-1", self.ctx_tech, self.ads)
        self.assertEqual(state_before.total_decisions, 1)
        self.assertEqual(state_after.total_decisions, 1)

    def test_batch_simulation_reproducible_and_linucb_beats_random(self):
        profiles = [
            SimProfileInput(
                profile_id="tech",
                label="Technologiczny",
                user_context=self.ctx_tech,
                traffic_weight=0.5,
                ad_ctr_probs={"ad-tech": 0.45, "ad-books": 0.05},
            ),
            SimProfileInput(
                profile_id="books",
                label="Czytelniczy",
                user_context=self.ctx_books,
                traffic_weight=0.5,
                ad_ctr_probs={"ad-tech": 0.05, "ad-books": 0.45},
            ),
        ]
        cfg = EngineConfigData(alpha=0.4, epsilon=0.1, ucb_c=1.0, use_warm_start=False)

        res1 = run_batch_simulation(
            num_requests=600,
            algorithms=["random", "epsilon_greedy", "ucb", "thompson_sampling", "linucb"],
            profiles=profiles,
            ad_ids=["ad-tech", "ad-books"],
            config=cfg,
            seed=42,
            sample_points=30,
        )
        res2 = run_batch_simulation(
            num_requests=600,
            algorithms=["random", "epsilon_greedy", "ucb", "thompson_sampling", "linucb"],
            profiles=profiles,
            ad_ids=["ad-tech", "ad-books"],
            config=cfg,
            seed=42,
            sample_points=30,
        )

        # Powtarzalność przy tym samym seedzie
        self.assertEqual(
            [r.final_cumulative_regret for r in res1],
            [r.final_cumulative_regret for r in res2],
        )

        by_algo = {r.algorithm: r for r in res1}
        # Na problemie czysto kontekstowym (symetryczne średnie globalne, różne preferencje per profil)
        # LinUCB osiąga drastycznie niższy żal niż random i bandyci bezkontekstowi
        self.assertLess(by_algo["linucb"].final_cumulative_regret, by_algo["random"].final_cumulative_regret * 0.5)
        self.assertLess(by_algo["linucb"].final_cumulative_regret, by_algo["ucb"].final_cumulative_regret * 0.6)
        self.assertGreater(by_algo["linucb"].optimal_selection_rate, 0.80)

        # Krzywa żalu jest niemalejąca i kończy się na kroku 600
        curve = by_algo["linucb"].curve
        self.assertEqual(curve[0].step, 1)
        self.assertEqual(curve[-1].step, 600)
        for i in range(1, len(curve)):
            self.assertGreaterEqual(curve[i].cumulative_regret, curve[i - 1].cumulative_regret)


class TestMabGrpcService(unittest.TestCase):
    def test_all_grpc_methods(self):
        import os
        import sys
        sys.path.append(os.path.join(os.path.dirname(__file__), "pb"))
        import mab_pb2
        from server import MabService

        svc = MabService()

        # GetConfig / UpdateConfig
        cfg = svc.GetConfig(mab_pb2.Empty(), None)
        self.assertEqual(cfg.algorithm, "linucb")

        updated = svc.UpdateConfig(
            mab_pb2.EngineConfig(
                algorithm="ucb",
                alpha=0.6,
                epsilon=0.15,
                ucb_c=1.2,
                warm_start_weight=0.25,
                use_warm_start=True,
            ),
            None,
        )
        self.assertEqual(updated.algorithm, "ucb")
        self.assertAlmostEqual(updated.ucb_c, 1.2)

        # GetNextAd & RecordEvent
        ctx_json = json.dumps({"age_group": "18-25", "device": "mobile", "interests": ["electronics"]})
        dec = svc.GetNextAd(
            mab_pb2.DecisionRequest(
                campaign_id="camp-1",
                user_context=ctx_json,
                available_ad_ids=["ad-1", "ad-2"],
            ),
            None,
        )
        self.assertIn(dec.selected_ad_id, ("ad-1", "ad-2"))
        self.assertEqual(dec.algorithm, "ucb")
        self.assertEqual(len(dec.candidate_scores), 2)
        self.assertGreater(len(dec.context_vector), 0)

        ev_resp = svc.RecordEvent(
            mab_pb2.EventRequest(
                campaign_id="camp-1",
                ad_id=dec.selected_ad_id,
                event_type="impression",
                user_context=ctx_json,
            ),
            None,
        )
        self.assertTrue(ev_resp.success)

        # GetModelState
        state = svc.GetModelState(
            mab_pb2.ModelStateRequest(
                campaign_id="camp-1",
                user_context=ctx_json,
                available_ad_ids=["ad-1", "ad-2"],
            ),
            None,
        )
        self.assertEqual(state.active_algorithm, "ucb")
        self.assertEqual(state.total_decisions, 1)
        self.assertEqual(len(state.ad_states), 2)

        # RunSimulation
        sim_resp = svc.RunSimulation(
            mab_pb2.SimulationRequest(
                num_requests=200,
                algorithms=["random", "ucb", "linucb"],
                ad_ids=["ad-1", "ad-2"],
                profiles=[
                    mab_pb2.SimulationProfile(
                        profile_id="p1",
                        label="Tech",
                        user_context=ctx_json,
                        traffic_weight=1.0,
                        ad_ctr_probs={"ad-1": 0.4, "ad-2": 0.05},
                    )
                ],
                seed=7,
                sample_points=20,
            ),
            None,
        )
        self.assertEqual(sim_resp.num_requests, 200)
        self.assertEqual(len(sim_resp.results), 3)

        # ResetModel
        rst = svc.ResetModel(mab_pb2.ResetModelRequest(keep_warm_start=False), None)
        self.assertTrue(rst.success)


if __name__ == "__main__":
    unittest.main()
