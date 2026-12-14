import os
import sys
from concurrent import futures

sys.path.append(os.path.join(os.path.dirname(__file__), "pb"))

import grpc
import mab_pb2
import mab_pb2_grpc

from algorithms import AdEvaluation, FeatureEncoder
from engine import EngineConfigData, MabManager
from simulator import SimProfileInput, run_batch_simulation


def _to_pb_ad_score(ev: AdEvaluation) -> mab_pb2.AdScore:
    return mab_pb2.AdScore(
        ad_id=ev.ad_id,
        expected_reward=ev.expected_reward,
        uncertainty=ev.uncertainty,
        total_score=ev.total_score,
        impressions=ev.impressions,
        clicks=ev.clicks,
        empirical_ctr=ev.empirical_ctr,
        alpha_param=ev.alpha_param,
        beta_param=ev.beta_param,
        selected=ev.selected,
    )


def _to_pb_config(cfg: EngineConfigData) -> mab_pb2.EngineConfig:
    return mab_pb2.EngineConfig(
        algorithm=cfg.algorithm,
        alpha=cfg.alpha,
        epsilon=cfg.epsilon,
        ucb_c=cfg.ucb_c,
        warm_start_weight=cfg.warm_start_weight,
        use_warm_start=cfg.use_warm_start,
    )


def _to_pb_features(vec) -> list:
    return [mab_pb2.FeatureEntry(name=name, value=val) for name, val in vec]


class MabService(mab_pb2_grpc.MabEngineServicer):
    def __init__(self):
        self.engine = MabManager(
            algorithm="linucb",
            alpha=0.5,
            epsilon=0.1,
            ucb_c=1.0,
            warm_start_weight=0.2,
            use_warm_start=True,
        )
        print("Silnik MAB (LinUCB / UCB / Thompson Sampling / Epsilon-Greedy / Random) podłączony.")

    def GetNextAd(self, request, context):
        print(f"\nOtrzymano żądanie z serwera Go | Kampania: {request.campaign_id}")
        decision = self.engine.choose_ad(
            campaign_id=request.campaign_id,
            user_context=request.user_context,
            available_ads=list(request.available_ad_ids),
        )

        print(
            f"Zwracam reklamę ID: {decision.selected_ad_id} "
            f"| algorytm={decision.algorithm} | tryb={decision.decision_mode}"
        )
        return mab_pb2.DecisionResponse(
            selected_ad_id=decision.selected_ad_id,
            algorithm=decision.algorithm,
            decision_mode=decision.decision_mode,
            compute_time_ms=decision.compute_time_ms,
            candidate_scores=[_to_pb_ad_score(s) for s in decision.candidate_scores],
            context_vector=_to_pb_features(decision.context_vector),
        )

    def RecordEvent(self, request, context):
        self.engine.update_stats(
            ad_id=request.ad_id,
            event_type=request.event_type,
            user_context=request.user_context,
        )
        return mab_pb2.EventResponse(success=True)

    def SyncState(self, request, context):
        historical_events = [
            {
                "ad_id": event.ad_id,
                "event_type": event.event_type,
                "user_context": event.user_context,
            }
            for event in request.history
        ]

        feature_schema = None
        if request.HasField("feature_schema"):
            fs = request.feature_schema
            feature_schema = (list(fs.age_groups), list(fs.devices), list(fs.interests))

        self.engine.hydrate(
            ad_contexts_map=dict(request.ad_contexts),
            historical_events=historical_events,
            replace_all=request.replace_all,
            feature_schema=feature_schema,
        )

        return mab_pb2.SyncResponse(
            success=True,
            message="Stan modeli MAB został odtworzony z historii zdarzeń",
        )

    def GetConfig(self, request, context):
        return _to_pb_config(self.engine.get_config())

    def UpdateConfig(self, request, context):
        try:
            updated = self.engine.update_config(
                algorithm=request.algorithm if request.algorithm else None,
                alpha=request.alpha,
                epsilon=request.epsilon,
                ucb_c=request.ucb_c,
                warm_start_weight=request.warm_start_weight,
                use_warm_start=request.use_warm_start,
            )
            return _to_pb_config(updated)
        except ValueError as exc:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(exc))

    def ResetModel(self, request, context):
        msg = self.engine.reset_model(
            keep_warm_start=request.keep_warm_start,
            ad_contexts=dict(request.ad_contexts),
        )
        return mab_pb2.ResetModelResponse(success=True, message=msg)

    def GetModelState(self, request, context):
        state = self.engine.get_model_state(
            campaign_id=request.campaign_id,
            user_context=request.user_context,
            available_ads=list(request.available_ad_ids),
        )
        return mab_pb2.ModelStateResponse(
            active_algorithm=state.active_algorithm,
            config=_to_pb_config(state.config),
            total_decisions=state.total_decisions,
            exploration_count=state.exploration_count,
            exploitation_count=state.exploitation_count,
            exploration_ratio=state.exploration_ratio,
            context_vector=_to_pb_features(state.context_vector),
            ad_states=[_to_pb_ad_score(s) for s in state.ad_states],
        )

    def RunSimulation(self, request, context):
        try:
            profiles = [
                SimProfileInput(
                    profile_id=p.profile_id,
                    label=p.label,
                    user_context=p.user_context,
                    traffic_weight=p.traffic_weight,
                    ad_ctr_probs=dict(p.ad_ctr_probs),
                )
                for p in request.profiles
            ]

            current_cfg = self.engine.get_config()
            if request.HasField("config"):
                sim_cfg = EngineConfigData(
                    algorithm=request.config.algorithm or current_cfg.algorithm,
                    alpha=request.config.alpha if request.config.alpha >= 0 else current_cfg.alpha,
                    epsilon=request.config.epsilon if 0 <= request.config.epsilon <= 1 else current_cfg.epsilon,
                    ucb_c=request.config.ucb_c if request.config.ucb_c >= 0 else current_cfg.ucb_c,
                    warm_start_weight=(
                        request.config.warm_start_weight
                        if request.config.warm_start_weight >= 0
                        else current_cfg.warm_start_weight
                    ),
                    use_warm_start=request.config.use_warm_start,
                )
            else:
                sim_cfg = current_cfg

            sim_encoder = self.engine.encoder
            if request.HasField("feature_schema"):
                fs = request.feature_schema
                if fs.age_groups or fs.devices or fs.interests:
                    sim_encoder = FeatureEncoder(
                        age_groups=list(fs.age_groups) or sim_encoder.age_groups,
                        devices=list(fs.devices) or sim_encoder.devices,
                        interests=list(fs.interests) or sim_encoder.interests,
                    )

            sim_results = run_batch_simulation(
                num_requests=request.num_requests or 500,
                algorithms=list(request.algorithms),
                profiles=profiles,
                ad_ids=list(request.ad_ids),
                ad_contexts=dict(request.ad_contexts),
                config=sim_cfg,
                seed=request.seed,
                sample_points=request.sample_points or 60,
                encoder=sim_encoder,
            )

            pb_results = [
                mab_pb2.AlgorithmSimResult(
                    algorithm=res.algorithm,
                    final_cumulative_regret=res.final_cumulative_regret,
                    total_clicks=res.total_clicks,
                    overall_ctr=res.overall_ctr,
                    exploration_ratio=res.exploration_ratio,
                    optimal_selection_rate=res.optimal_selection_rate,
                    curve=[
                        mab_pb2.RegretPoint(
                            step=pt.step,
                            cumulative_regret=pt.cumulative_regret,
                            cumulative_ctr=pt.cumulative_ctr,
                        )
                        for pt in res.curve
                    ],
                    ad_selections=res.ad_selections,
                )
                for res in sim_results
            ]

            return mab_pb2.SimulationResponse(
                num_requests=max(10, min(int(request.num_requests or 500), 20000)),
                results=pb_results,
            )
        except ValueError as exc:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(exc))


def serve():
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    mab_pb2_grpc.add_MabEngineServicer_to_server(MabService(), server)
    server.add_insecure_port("[::]:50051")
    server.start()

    print("Mikroserwis MAB uruchomiony. Nasłuchuję na porcie 50051...")
    server.wait_for_termination()


if __name__ == "__main__":
    serve()
