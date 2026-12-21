import { useCallback, useEffect, useState } from 'react';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    Legend,
    ResponsiveContainer,
    CartesianGrid,
    PieChart,
    Pie,
    Cell,
} from 'recharts';
import { apiClient } from '../api/client';
import { formatAlgorithmName } from '../utils/algorithms';

const PIE_COLORS = ['#2563eb', '#f59e0b'];

export default function MabStatePage() {
    const [campaigns, setCampaigns] = useState([]);
    const [features, setFeatures] = useState({ age_groups: [], devices: [], interests: [] });
    const [campaignId, setCampaignId] = useState('');
    const [ageGroup, setAgeGroup] = useState('18-25');
    const [device, setDevice] = useState('mobile');
    const [interests, setInterests] = useState(['electronics']);

    const [modelState, setModelState] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        const init = async () => {
            try {
                const [campRes, featRes] = await Promise.all([
                    apiClient.get('/campaigns'),
                    apiClient.get('/public/context-features'),
                ]);
                const list = campRes.data || [];
                setCampaigns(list);
                const preferred = list.find((c) => c.status === 'active') || list[0];
                if (preferred) setCampaignId(preferred.id);

                if (featRes.data) {
                    const ag = featRes.data.age_groups || [];
                    const dev = featRes.data.devices || [];
                    const ints = featRes.data.interests || [];
                    setFeatures({ age_groups: ag, devices: dev, interests: ints });
                    if (ag.length && !ag.some((x) => x.feature_key === '18-25')) setAgeGroup(ag[0].feature_key);
                    if (dev.length && !dev.some((x) => x.feature_key === 'mobile')) setDevice(dev[0].feature_key);
                    if (ints.length && !ints.some((x) => x.feature_key === 'electronics')) {
                        setInterests([ints[0].feature_key]);
                    }
                }
            } catch (err) {
                console.error(err);
                setError('Nie udało się pobrać kampanii lub słownika cech.');
            }
        };
        init();
    }, []);

    const fetchModelState = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const params = new URLSearchParams();
            if (campaignId) params.set('campaign_id', campaignId);
            params.set('age_group', ageGroup);
            params.set('device', device);
            interests.forEach((i) => params.append('interests', i));

            const res = await apiClient.get(`/admin/mab/state?${params.toString()}`);
            setModelState(res.data);
        } catch (err) {
            setError(err.response?.data || 'Nie udało się pobrać stanu modelu MAB.');
        } finally {
            setLoading(false);
        }
    }, [campaignId, ageGroup, device, interests]);

    useEffect(() => {
        fetchModelState();
    }, [fetchModelState]);

    const toggleInterest = (key) => {
        setInterests((prev) =>
            prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
        );
    };

    const featureLabelMap = Object.fromEntries(
        [...features.age_groups, ...features.devices, ...features.interests].map((f) => [
            f.feature_key,
            f.label,
        ])
    );

    const formatFeatureName = (rawName) => {
        if (rawName === 'bias') return 'Bias';
        const [prefix, key] = rawName.split(':');
        const label = featureLabelMap[key] || key;
        if (prefix === 'age') return `Wiek: ${label}`;
        if (prefix === 'device') return `Urządzenie: ${label}`;
        if (prefix === 'interest') return `Zainteresowanie: ${label}`;
        return rawName;
    };

    const chartData = (modelState?.ad_states || []).map((ad, idx) => ({
        name: `Kreacja #${idx + 1}`,
        expected: Number((ad.expected_reward * 100).toFixed(2)),
        uncertainty: Number((ad.uncertainty * 100).toFixed(2)),
        totalScore: Number((ad.total_score * 100).toFixed(2)),
    }));

    const pieData = modelState
        ? [
              { name: 'Eksploatacja', value: modelState.exploitation_count || 0 },
              { name: 'Eksploracja', value: modelState.exploration_count || 0 },
          ]
        : [];

    const totalDecisions = modelState?.total_decisions || 0;
    const isThompson = modelState?.active_algorithm === 'thompson_sampling';

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Stan wewnętrzny modelu MAB</h1>
                    <p>Podgląd estymowanej nagrody (CTR), przedziałów ufności (bonusu niepewności) oraz proporcji eksploracji do eksploatacji dla wybranego kontekstu.</p>
                </div>
                <button type="button" className="admin-btn admin-btn-secondary" onClick={fetchModelState}>
                    Odśwież stan
                </button>
            </div>

            {error && <div className="admin-alert is-error">{error}</div>}

            <div className="admin-card">
                <h2>Kontekst inspekcji</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>Kampania</label>
                        <select
                            className="admin-select"
                            style={{ width: '100%' }}
                            value={campaignId}
                            onChange={(e) => setCampaignId(e.target.value)}
                        >
                            {campaigns.length === 0 && <option value="">Brak kampanii</option>}
                            {campaigns.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name} ({c.status})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>Grupa wiekowa</label>
                        <select
                            className="admin-select"
                            style={{ width: '100%' }}
                            value={ageGroup}
                            onChange={(e) => setAgeGroup(e.target.value)}
                        >
                            {features.age_groups.map((f) => (
                                <option key={f.feature_key} value={f.feature_key}>{f.label}</option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontWeight: 700, marginBottom: '6px', fontSize: '0.84rem' }}>Urządzenie</label>
                        <select
                            className="admin-select"
                            style={{ width: '100%' }}
                            value={device}
                            onChange={(e) => setDevice(e.target.value)}
                        >
                            {features.devices.map((f) => (
                                <option key={f.feature_key} value={f.feature_key}>{f.label}</option>
                            ))}
                        </select>
                    </div>
                </div>

                <div style={{ marginTop: '14px' }}>
                    <span style={{ display: 'block', fontWeight: 700, marginBottom: '8px', fontSize: '0.84rem' }}>Zainteresowania profilu</span>
                    <div className="admin-pill-group">
                        {features.interests.map((f) => {
                            const active = interests.includes(f.feature_key);
                            return (
                                <label key={f.feature_key} className={`admin-pill ${active ? 'is-active' : ''}`}>
                                    <input
                                        type="checkbox"
                                        checked={active}
                                        onChange={() => toggleInterest(f.feature_key)}
                                    />
                                    <span>{f.label}</span>
                                </label>
                            );
                        })}
                    </div>
                </div>
            </div>

            {loading && !modelState ? (
                <div className="admin-card">Ładowanie stanu modelu...</div>
            ) : modelState && (
                <>
                    <div className="admin-kpi-grid">
                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Aktywny algorytm</div>
                            <div className="admin-kpi-value" style={{ fontSize: '1.35rem' }}>
                                {formatAlgorithmName(modelState.active_algorithm)}
                            </div>
                            <div className="admin-kpi-sub">
                                α={modelState.config?.alpha ?? 0.5} | ε={modelState.config?.epsilon ?? 0.1} | c={modelState.config?.ucb_c ?? 1.0}
                            </div>
                        </div>

                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Decyzje od ostatniego resetu</div>
                            <div className="admin-kpi-value">{totalDecisions}</div>
                            <div className="admin-kpi-sub">Łączna liczba wywołań GetNextAd</div>
                        </div>

                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Eksploatacja</div>
                            <div className="admin-kpi-value">
                                {totalDecisions > 0 ? `${(((modelState.exploitation_count || 0) / totalDecisions) * 100).toFixed(1)}%` : '0%'}
                            </div>
                            <div className="admin-kpi-sub">{modelState.exploitation_count || 0} decyzji zachłannych</div>
                        </div>

                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Eksploracja</div>
                            <div className="admin-kpi-value">
                                {totalDecisions > 0 ? `${((modelState.exploration_ratio || 0) * 100).toFixed(1)}%` : '0%'}
                            </div>
                            <div className="admin-kpi-sub">{modelState.exploration_count || 0} decyzji badawczych</div>
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: '20px' }}>
                        <div className="admin-card">
                            <h2>Estymowany CTR + bonus niepewności (przedział ufności)</h2>
                            {chartData.length === 0 ? (
                                <p style={{ color: '#667085' }}>Wybrana kampania nie posiada kreacji reklamowych.</p>
                            ) : (
                                <div style={{ height: '300px', width: '100%' }}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf2" />
                                            <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                                            <YAxis unit="%" />
                                            <Tooltip formatter={(val) => `${val}%`} />
                                            <Legend />
                                            <Bar dataKey="expected" stackId="score" fill="#2563eb" name="Estymowany CTR (eksploatacja)" radius={[0, 0, 4, 4]} />
                                            <Bar dataKey="uncertainty" stackId="score" fill="#93c5fd" name="Bonus niepewności (eksploracja)" radius={[4, 4, 0, 0]} />
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>

                        <div className="admin-card">
                            <h2>Proporcja eksploracja / eksploatacja</h2>
                            {totalDecisions === 0 ? (
                                <p style={{ color: '#667085', marginTop: '24px' }}>
                                    Brak zarejestrowanych decyzji od startu lub resetu. Otwórz Sklep demo lub uruchom Symulator (tryb Live), aby zebrać decyzje.
                                </p>
                            ) : (
                                <div style={{ height: '300px', width: '100%' }}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <PieChart>
                                            <Pie
                                                data={pieData}
                                                dataKey="value"
                                                nameKey="name"
                                                cx="50%"
                                                cy="48%"
                                                innerRadius={55}
                                                outerRadius={90}
                                                paddingAngle={3}
                                                label
                                            >
                                                {pieData.map((entry, index) => (
                                                    <Cell key={entry.name} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                                                ))}
                                            </Pie>
                                            <Tooltip />
                                            <Legend />
                                        </PieChart>
                                    </ResponsiveContainer>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="admin-card">
                        <h2>Szczegółowe parametry decyzyjne kreacji w tym kontekście</h2>
                        <div className="admin-table-wrap">
                            <table className="admin-table">
                                <thead>
                                    <tr>
                                        <th>Kreacja</th>
                                        <th>Estymowany CTR</th>
                                        <th>Niepewność (±)</th>
                                        <th>Wynik końcowy</th>
                                        <th>Kliknięcia / Wyświetlenia</th>
                                        <th>CTR empiryczny</th>
                                        {isThompson && <th>Rozkład Beta (α, β)</th>}
                                        <th>Decyzja</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(modelState.ad_states || []).length === 0 ? (
                                        <tr>
                                            <td colSpan={isThompson ? 8 : 7} style={{ color: '#667085' }}>Brak kreacji w kampanii.</td>
                                        </tr>
                                    ) : (
                                        modelState.ad_states.map((ad, idx) => (
                                            <tr key={ad.ad_id}>
                                                <td>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                        {ad.image_url && (
                                                            <img
                                                                src={ad.image_url}
                                                                alt={`Kreacja #${idx + 1}`}
                                                                className="admin-thumb admin-thumb-lg"
                                                            />
                                                        )}
                                                        <strong style={{ whiteSpace: 'nowrap' }}>Kreacja #{idx + 1}</strong>
                                                    </div>
                                                </td>
                                                <td><strong>{(ad.expected_reward * 100).toFixed(2)}%</strong></td>
                                                <td>+{(ad.uncertainty * 100).toFixed(2)}%</td>
                                                <td><strong>{(ad.total_score * 100).toFixed(2)}%</strong></td>
                                                <td>{ad.clicks} / {ad.impressions}</td>
                                                <td>{(ad.empirical_ctr * 100).toFixed(2)}%</td>
                                                {isThompson && (
                                                    <td>
                                                        Beta({ad.alpha_param?.toFixed(1)}, {ad.beta_param?.toFixed(1)})
                                                    </td>
                                                )}
                                                <td>
                                                    {ad.selected ? (
                                                        <span className="admin-badge is-green">Lider w kontekście</span>
                                                    ) : (
                                                        <span className="admin-badge">Kandydat</span>
                                                    )}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="admin-card">
                        <h3>Zakodowany wektor cech kontekstowych xₜ (wymiar d = {(modelState.context_vector || []).length})</h3>
                        <div className="admin-pill-group">
                            {(modelState.context_vector || []).map((entry) => (
                                <span
                                    key={entry.name}
                                    className={`admin-badge ${entry.value > 0 ? 'is-blue' : ''}`}
                                >
                                    {formatFeatureName(entry.name)} = {entry.value}
                                </span>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
