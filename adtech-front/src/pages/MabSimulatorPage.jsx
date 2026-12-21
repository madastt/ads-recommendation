import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    LineChart,
    Line,
    XAxis,
    YAxis,
    Tooltip,
    Legend,
    ResponsiveContainer,
    CartesianGrid,
} from 'recharts';
import { apiClient } from '../api/client';
import { formatAlgorithmName } from '../utils/algorithms';

const ALGO_OPTIONS = [
    { id: 'random', label: 'Random', color: '#94a3b8' },
    { id: 'epsilon_greedy', label: 'Epsilon-Greedy', color: '#f59e0b' },
    { id: 'ucb', label: 'UCB1', color: '#8b5cf6' },
    { id: 'thompson_sampling', label: 'Thompson Sampling', color: '#10b981' },
    { id: 'linucb', label: 'LinUCB', color: '#2563eb' },
];

const DEFAULT_PROFILES = [
    {
        profile_id: 'technology',
        label: 'Technologiczny (18-25, mobile)',
        traffic_weight: 34,
        user_context: { age_group: '18-25', device: 'mobile', interests: ['electronics', 'gaming'] },
    },
    {
        profile_id: 'active',
        label: 'Aktywny (26-35, desktop)',
        traffic_weight: 33,
        user_context: { age_group: '26-35', device: 'desktop', interests: ['sport', 'fashion'] },
    },
    {
        profile_id: 'reader',
        label: 'Czytelniczy (50+, tablet)',
        traffic_weight: 33,
        user_context: { age_group: '50+', device: 'tablet', interests: ['books'] },
    },
];

const parseJsonSafe = (raw) => {
    try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw || {};
    } catch {
        return {};
    }
};

const computeDefaultCtrMatrix = (profiles, ads) => {
    const matrix = {};
    profiles.forEach((profile, pIdx) => {
        matrix[profile.profile_id] = {};
        const pCtx = profile.user_context;
        ads.forEach((ad, aIdx) => {
            const adFeat = parseJsonSafe(ad.context_features);
            let matches = 0;
            const ages = (Array.isArray(adFeat.target_age) ? adFeat.target_age : [adFeat.target_age]).filter(Boolean);
            const devs = (Array.isArray(adFeat.device) ? adFeat.device : [adFeat.device]).filter(Boolean);
            const ints = (Array.isArray(adFeat.interests) ? adFeat.interests : []).filter(Boolean);
            const hasAnyFeature = ages.length > 0 || devs.length > 0 || ints.length > 0;

            if (ages.includes(pCtx.age_group)) matches += 1;
            if (devs.includes(pCtx.device)) matches += 1;
            if (pCtx.interests.some((i) => ints.includes(i))) matches += 2;

            if (matches >= 2) {
                matrix[profile.profile_id][ad.id] = 40;
            } else if (matches === 1) {
                matrix[profile.profile_id][ad.id] = 18;
            } else if (!hasAnyFeature) {
                // Fallback dla zróżnicowania wyłącznie gdy kreacja nie ma żadnych zdefiniowanych cech
                matrix[profile.profile_id][ad.id] = aIdx % profiles.length === pIdx ? 35 : 6;
            } else {
                matrix[profile.profile_id][ad.id] = 6;
            }
        });
    });
    return matrix;
};

export default function MabSimulatorPage() {
    const navigate = useNavigate();

    const [campaigns, setCampaigns] = useState([]);
    const [campaignId, setCampaignId] = useState('');
    const [ads, setAds] = useState([]);
    const [loadingAds, setLoadingAds] = useState(false);
    const [featureLabels, setFeatureLabels] = useState({});

    const [profiles, setProfiles] = useState(DEFAULT_PROFILES);
    const [ctrMatrix, setCtrMatrix] = useState({});
    const [numRequests, setNumRequests] = useState(1000);
    const [liveRequests, setLiveRequests] = useState(150);
    const [seed, setSeed] = useState(42);
    const [selectedAlgos, setSelectedAlgos] = useState(ALGO_OPTIONS.map((a) => a.id));

    const [runningSim, setRunningSim] = useState(false);
    const [runningLive, setRunningLive] = useState(false);
    const [simResult, setSimResult] = useState(null);
    const [liveResult, setLiveResult] = useState(null);
    const [chartMetric, setChartMetric] = useState('regret');
    const [error, setError] = useState('');

    useEffect(() => {
        apiClient.get('/campaigns')
            .then((res) => {
                const list = res.data || [];
                setCampaigns(list);
                const active = list.find((c) => c.status === 'active') || list[0];
                if (active) setCampaignId(active.id);
            })
            .catch(() => setError('Nie udało się pobrać listy kampanii.'));

        apiClient.get('/public/context-features')
            .then((res) => {
                const map = {};
                (res.data?.items || []).forEach((item) => {
                    map[item.feature_key] = item.label;
                });
                setFeatureLabels(map);
            })
            .catch(() => {});
    }, []);

    useEffect(() => {
        if (!campaignId) {
            setAds([]);
            return;
        }
        setLoadingAds(true);
        setSimResult(null);
        setLiveResult(null);
        apiClient.get(`/campaigns/${campaignId}/ads`)
            .then((res) => {
                const adList = res.data || [];
                setAds(adList);
                setCtrMatrix(computeDefaultCtrMatrix(profiles, adList));
            })
            .catch(() => setError('Nie udało się pobrać reklam wybranej kampanii.'))
            .finally(() => setLoadingAds(false));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [campaignId]);

    const toggleAlgo = (id) => {
        setSelectedAlgos((prev) =>
            prev.includes(id)
                ? prev.length > 1 ? prev.filter((x) => x !== id) : prev
                : [...prev, id]
        );
    };

    const updateCtrCell = (profileId, adId, pctVal) => {
        const clamped = Math.max(0, Math.min(100, Number(pctVal) || 0));
        setCtrMatrix((prev) => ({
            ...prev,
            [profileId]: {
                ...(prev[profileId] || {}),
                [adId]: clamped,
            },
        }));
    };

    const updateProfileWeight = (profileId, weightVal) => {
        const val = Math.max(0, Number(weightVal) || 0);
        setProfiles((prev) =>
            prev.map((p) => (p.profile_id === profileId ? { ...p, traffic_weight: val } : p))
        );
    };

    const buildProfilesPayload = () =>
        profiles.map((p) => {
            const adCtrProbs = {};
            ads.forEach((ad) => {
                const pct = ctrMatrix[p.profile_id]?.[ad.id] ?? 10;
                adCtrProbs[ad.id] = Number(pct) / 100.0;
            });
            return {
                profile_id: p.profile_id,
                label: p.label,
                user_context: p.user_context,
                traffic_weight: Number(p.traffic_weight) || 1,
                ad_ctr_probs: adCtrProbs,
            };
        });

    const handleRunBatchSimulation = async () => {
        setError('');
        setRunningSim(true);
        try {
            const res = await apiClient.post('/admin/mab/simulate', {
                campaign_id: campaignId,
                num_requests: Number(numRequests),
                algorithms: selectedAlgos,
                profiles: buildProfilesPayload(),
                seed: Number(seed) || 0,
                sample_points: 60,
            });
            setSimResult(res.data);
        } catch (err) {
            setError(err.response?.data || 'Nie udało się uruchomić symulacji porównawczej.');
        } finally {
            setRunningSim(false);
        }
    };

    const handleRunLiveSimulation = async () => {
        if (
            !window.confirm(
                `Wygenerować ${liveRequests} syntetycznych żądań i zapisać je bezpośrednio w kampanii (tabele ad_decisions i events + aktualizacja żywego modelu)?`
            )
        ) {
            return;
        }

        setError('');
        setRunningLive(true);
        setLiveResult(null);
        try {
            const res = await apiClient.post('/admin/mab/simulate/live', {
                campaign_id: campaignId,
                num_requests: Number(liveRequests),
                profiles: buildProfilesPayload(),
                seed: Number(seed) || 0,
            });
            setLiveResult(res.data);
        } catch (err) {
            setError(err.response?.data || 'Nie udało się zasilić kampanii ruchem syntetycznym.');
        } finally {
            setRunningLive(false);
        }
    };

    const chartSeriesData = useMemo(() => {
        if (!simResult?.results?.length) return [];
        const stepsMap = new Map();

        simResult.results.forEach((algoRes) => {
            (algoRes.curve || []).forEach((pt) => {
                if (!stepsMap.has(pt.step)) {
                    stepsMap.set(pt.step, { step: pt.step });
                }
                const row = stepsMap.get(pt.step);
                row[algoRes.algorithm] =
                    chartMetric === 'regret'
                        ? Number(pt.cumulative_regret.toFixed(2))
                        : Number((pt.cumulative_ctr * 100).toFixed(2));
            });
        });

        return Array.from(stepsMap.values()).sort((a, b) => a.step - b.step);
    }, [simResult, chartMetric]);

    const hasEnoughAds = ads.length >= 2;

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Symulator ruchu i porównanie strategii MAB</h1>
                    <p>Generuj syntetyczny ruch na podstawie zadanych rozkładów CTR, porównuj skumulowany żal R(T) między algorytmami lub zasil kampanię danymi demonstracyjnymi.</p>
                </div>
            </div>

            {error && <div className="admin-alert is-error">{error}</div>}

            <div className="admin-card">
                <h2>1. Wybór kampanii i parametrów symulacji</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>Kampania źródłowa</label>
                        <select
                            className="admin-select"
                            style={{ width: '100%' }}
                            value={campaignId}
                            onChange={(e) => setCampaignId(e.target.value)}
                        >
                            {campaigns.length === 0 && <option value="">Brak kampanii</option>}
                            {campaigns.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}{c.status !== 'active' ? ' — archiwalna' : ''}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>
                            Liczba żądań
                        </label>
                        <input
                            type="number"
                            className="admin-input"
                            style={{ width: '100%' }}
                            min="50"
                            max="10000"
                            step="50"
                            value={numRequests}
                            onChange={(e) => setNumRequests(e.target.value)}
                        />
                    </div>

                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>
                            Ziarno losowania (0 = losowe)
                        </label>
                        <input
                            type="number"
                            className="admin-input"
                            style={{ width: '100%' }}
                            min="0"
                            value={seed}
                            onChange={(e) => setSeed(e.target.value)}
                        />
                    </div>
                </div>

                <div style={{ marginTop: '14px' }}>
                    <span style={{ display: 'block', fontWeight: 700, marginBottom: '8px', fontSize: '0.84rem' }}>
                        Porównywane algorytmy
                    </span>
                    <div className="admin-pill-group">
                        {ALGO_OPTIONS.map((algo) => {
                            const checked = selectedAlgos.includes(algo.id);
                            return (
                                <label key={algo.id} className={`admin-pill ${checked ? 'is-active' : ''}`}>
                                    <input type="checkbox" checked={checked} onChange={() => toggleAlgo(algo.id)} />
                                    <span
                                        style={{
                                            width: '10px',
                                            height: '10px',
                                            borderRadius: '50%',
                                            background: algo.color,
                                            display: 'inline-block',
                                        }}
                                    />
                                    <span>{algo.label}</span>
                                </label>
                            );
                        })}
                    </div>
                </div>
            </div>

            {!loadingAds && !hasEnoughAds ? (
                <div className="admin-alert is-info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                    <span>
                        Wybrana kampania posiada obecnie <strong>{ads.length}</strong> {ads.length === 1 ? 'kreację' : 'kreacji'}.
                        Aby uruchomić symulator, dodaj co najmniej <strong>2 banery</strong> w tej kampanii.
                    </span>
                    <button type="button" className="admin-btn admin-btn-sm" onClick={() => navigate('/')}>
                        Przejdź do kampanii
                    </button>
                </div>
            ) : (
                <>
                    <div className="admin-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                            <h2 style={{ margin: 0 }}>2. Macierz prawdopodobieństw kliknięć CTR (%) per profil i kreacja</h2>
                            <button
                                type="button"
                                className="admin-btn admin-btn-secondary admin-btn-sm"
                                onClick={() => setCtrMatrix(computeDefaultCtrMatrix(profiles, ads))}
                            >
                                Auto-dopasuj CTR do cech kreacji
                            </button>
                        </div>

                        <div className="admin-table-wrap">
                            <table className="admin-table">
                                <thead>
                                    <tr>
                                        <th>Profil użytkownika</th>
                                        <th style={{ width: '110px' }}>Udział ruchu</th>
                                        {ads.map((ad, idx) => (
                                            <th key={ad.id}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    {ad.image_url && <img src={ad.image_url} alt={`Kreacja #${idx + 1}`} className="admin-thumb" />}
                                                    <span>Kreacja #{idx + 1}</span>
                                                </div>
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {profiles.map((prof) => (
                                        <tr key={prof.profile_id}>
                                            <td>
                                                <strong>{prof.label}</strong>
                                                <div style={{ fontSize: '0.76rem', color: '#667085' }}>
                                                    {prof.user_context.interests.map((k) => featureLabels[k] || k).join(', ')}
                                                </div>
                                            </td>
                                            <td>
                                                <input
                                                    type="number"
                                                    className="admin-input"
                                                    style={{ width: '80px', padding: '5px 8px' }}
                                                    min="0"
                                                    max="100"
                                                    value={prof.traffic_weight}
                                                    onChange={(e) => updateProfileWeight(prof.profile_id, e.target.value)}
                                                />
                                            </td>
                                            {ads.map((ad) => (
                                                <td key={ad.id}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <input
                                                            type="number"
                                                            className="admin-input"
                                                            style={{ width: '74px', padding: '5px 8px' }}
                                                            min="0"
                                                            max="100"
                                                            step="1"
                                                            value={ctrMatrix[prof.profile_id]?.[ad.id] ?? 10}
                                                            onChange={(e) => updateCtrCell(prof.profile_id, ad.id, e.target.value)}
                                                        />
                                                        <span style={{ color: '#667085' }}>%</span>
                                                    </div>
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', paddingTop: '14px', borderTop: '1px solid #e5eaf2' }}>
                            <button
                                type="button"
                                className="admin-btn"
                                onClick={handleRunBatchSimulation}
                                disabled={runningSim || runningLive}
                            >
                                {runningSim ? 'Obliczanie symulacji...' : 'Uruchom symulację porównawczą'}
                            </button>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <label style={{ fontSize: '0.84rem', color: '#475569' }}>
                                    Liczba żądań:
                                    <input
                                        type="number"
                                        className="admin-input"
                                        style={{ width: '84px', marginLeft: '6px', padding: '6px 8px' }}
                                        min="10"
                                        max="2000"
                                        step="10"
                                        value={liveRequests}
                                        onChange={(e) => setLiveRequests(e.target.value)}
                                    />
                                </label>
                                <button
                                    type="button"
                                    className="admin-btn admin-btn-success"
                                    onClick={handleRunLiveSimulation}
                                    disabled={runningLive || runningSim}
                                >
                                    {runningLive ? 'Zasilanie kampanii...' : 'Zasil kampanię ruchem syntetycznym'}
                                </button>
                            </div>
                        </div>
                    </div>

                    {liveResult && (
                        <div className="admin-alert is-success" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                            <div>
                                <strong>Zasilenie kampanii zakończone ({formatAlgorithmName(liveResult.algorithm)}):</strong> wygenerowano{' '}
                                <strong>{liveResult.num_requests}</strong> żądań, <strong>{liveResult.total_clicks}</strong> kliknięć (CTR{' '}
                                <strong>{(liveResult.overall_ctr * 100).toFixed(2)}%</strong>), skumulowany żal:{' '}
                                <strong>{liveResult.cumulative_regret}</strong>.
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button type="button" className="admin-btn admin-btn-sm" onClick={() => navigate('/admin/mab/state')}>
                                    Zobacz stan modelu
                                </button>
                                <button type="button" className="admin-btn admin-btn-secondary admin-btn-sm" onClick={() => navigate('/admin/decisions')}>
                                    Zobacz historię decyzji
                                </button>
                            </div>
                        </div>
                    )}

                    {simResult && (
                        <>
                            <div className="admin-card">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '12px' }}>
                                    <h2 style={{ margin: 0 }}>
                                        {chartMetric === 'regret'
                                            ? `Wykres skumulowanego żalu R(T) dla ${simResult.num_requests} żądań`
                                            : `Wykres skumulowanego CTR (%) dla ${simResult.num_requests} żądań`}
                                    </h2>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <button
                                            type="button"
                                            className={`admin-btn admin-btn-sm ${chartMetric === 'regret' ? '' : 'admin-btn-secondary'}`}
                                            onClick={() => setChartMetric('regret')}
                                        >
                                            Skumulowany żal R(T)
                                        </button>
                                        <button
                                            type="button"
                                            className={`admin-btn admin-btn-sm ${chartMetric === 'ctr' ? '' : 'admin-btn-secondary'}`}
                                            onClick={() => setChartMetric('ctr')}
                                        >
                                            Skumulowany CTR (%)
                                        </button>
                                    </div>
                                </div>

                                <div style={{ height: '360px', width: '100%' }}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <LineChart data={chartSeriesData} margin={{ top: 10, right: 24, left: 6, bottom: 10 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf2" />
                                            <XAxis dataKey="step" name="Krok t" />
                                            <YAxis unit={chartMetric === 'ctr' ? '%' : ''} />
                                            <Tooltip />
                                            <Legend />
                                            {ALGO_OPTIONS.filter((a) =>
                                                simResult.results.some((r) => r.algorithm === a.id)
                                            ).map((algo) => (
                                                <Line
                                                    key={algo.id}
                                                    type="monotone"
                                                    dataKey={algo.id}
                                                    name={algo.label}
                                                    stroke={algo.color}
                                                    strokeWidth={algo.id === 'linucb' ? 3 : 2}
                                                    dot={false}
                                                />
                                            ))}
                                        </LineChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>

                            <div className="admin-card">
                                <h2>Podsumowanie porównania strategii</h2>
                                <div className="admin-table-wrap">
                                    <table className="admin-table">
                                        <thead>
                                            <tr>
                                                <th>Algorytm</th>
                                                <th>Końcowy żal R(T)</th>
                                                <th>Łączne kliknięcia</th>
                                                <th>Średni CTR</th>
                                                <th>Wybory optymalne</th>
                                                <th>Udział eksploracji</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {[...simResult.results]
                                                .sort((a, b) => a.final_cumulative_regret - b.final_cumulative_regret)
                                                .map((res, idx) => (
                                                    <tr key={res.algorithm}>
                                                        <td>
                                                            <strong>{ALGO_OPTIONS.find((a) => a.id === res.algorithm)?.label || res.algorithm}</strong>
                                                            {idx === 0 && (
                                                                <span className="admin-badge is-green" style={{ marginLeft: '8px' }}>
                                                                    Najniższy żal
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td><strong>{res.final_cumulative_regret.toFixed(2)}</strong></td>
                                                        <td>{res.total_clicks} / {simResult.num_requests}</td>
                                                        <td>{(res.overall_ctr * 100).toFixed(2)}%</td>
                                                        <td>{(res.optimal_selection_rate * 100).toFixed(1)}%</td>
                                                        <td>{(res.exploration_ratio * 100).toFixed(1)}%</td>
                                                    </tr>
                                                ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                    )}
                </>
            )}
        </div>
    );
}
