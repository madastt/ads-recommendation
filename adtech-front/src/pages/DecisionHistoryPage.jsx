import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import { formatAlgorithmName } from '../utils/algorithms';

const parseContext = (raw) => {
    try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw || {};
    } catch {
        return {};
    }
};

export default function DecisionHistoryPage() {
    const [campaigns, setCampaigns] = useState([]);
    const [featureLabels, setFeatureLabels] = useState({});
    const [statusFilter, setStatusFilter] = useState('all');
    const [campaignFilter, setCampaignFilter] = useState('');
    const [algorithmFilter, setAlgorithmFilter] = useState('');
    const [limit, setLimit] = useState(50);

    const [data, setData] = useState({ summary: null, decisions: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        apiClient.get('/campaigns')
            .then((res) => setCampaigns(res.data || []))
            .catch(() => {});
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

    const fetchDecisions = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const params = new URLSearchParams();
            if (statusFilter !== 'all') params.set('status', statusFilter);
            if (campaignFilter) params.set('campaign_id', campaignFilter);
            if (algorithmFilter) params.set('algorithm', algorithmFilter);
            params.set('limit', String(limit));

            const res = await apiClient.get(`/admin/decisions?${params.toString()}`);
            setData({
                summary: res.data?.summary || null,
                decisions: res.data?.decisions || [],
            });
        } catch (err) {
            setError(err.response?.data || 'Nie udało się pobrać historii decyzji serwowania.');
        } finally {
            setLoading(false);
        }
    }, [statusFilter, campaignFilter, algorithmFilter, limit]);

    useEffect(() => {
        fetchDecisions();
    }, [fetchDecisions]);

    const summary = data.summary || {
        total: 0,
        clicked_count: 0,
        impression_only_count: 0,
        avg_latency_ms: 0,
    };

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Historia decyzji serwowania reklam</h1>
                    <p>Rejestr ostatnich żądań wyboru reklamy wraz ze statusem interakcji, aktywnym algorytmem, czasem decyzji algorytmu i kontekstem użytkownika.</p>
                </div>
                <button type="button" className="admin-btn admin-btn-secondary" onClick={fetchDecisions}>
                    Odśwież
                </button>
            </div>

            {error && <div className="admin-alert is-error">{error}</div>}

            <div className="admin-kpi-grid">
                <div className="admin-kpi-card">
                    <div className="admin-kpi-label">Łącznie decyzji (filtr)</div>
                    <div className="admin-kpi-value">{summary.total}</div>
                </div>
                <div className="admin-kpi-card">
                    <div className="admin-kpi-label">Zakończone kliknięciem</div>
                    <div className="admin-kpi-value">{summary.clicked_count}</div>
                    <div className="admin-kpi-sub">
                        CTR: {summary.total > 0 ? `${((summary.clicked_count / summary.total) * 100).toFixed(2)}%` : '0.00%'}
                    </div>
                </div>
                <div className="admin-kpi-card">
                    <div className="admin-kpi-label">Tylko wyświetlenie</div>
                    <div className="admin-kpi-value">{summary.impression_only_count}</div>
                </div>
                <div className="admin-kpi-card">
                    <div className="admin-kpi-label">Śr. czas decyzji algorytmu</div>
                    <div className="admin-kpi-value">{Number(summary.avg_latency_ms || 0).toFixed(2)} ms</div>
                </div>
            </div>

            <div className="admin-card">
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '16px' }}>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#667085' }}>Status interakcji</label>
                        <select className="admin-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                            <option value="all">Wszystkie</option>
                            <option value="clicked">Tylko kliknięte</option>
                            <option value="impression_only">Tylko wyświetlenie (bez kliknięcia)</option>
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#667085' }}>Kampania</label>
                        <select className="admin-select" value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)}>
                            <option value="">Wszystkie kampanie</option>
                            {campaigns.map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#667085' }}>Algorytm</label>
                        <select className="admin-select" value={algorithmFilter} onChange={(e) => setAlgorithmFilter(e.target.value)}>
                            <option value="">Wszystkie algorytmy</option>
                            <option value="linucb">LinUCB</option>
                            <option value="ucb">UCB1</option>
                            <option value="thompson_sampling">Thompson Sampling</option>
                            <option value="epsilon_greedy">Epsilon-Greedy</option>
                            <option value="random">Random</option>
                        </select>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#667085' }}>Limit wierszy</label>
                        <select className="admin-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                            <option value={25}>25</option>
                            <option value={50}>50</option>
                            <option value={100}>100</option>
                            <option value={200}>200</option>
                        </select>
                    </div>
                </div>

                {loading ? (
                    <p style={{ color: '#667085' }}>Ładowanie historii decyzji...</p>
                ) : (
                    <div className="admin-table-wrap">
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Czas</th>
                                    <th>Kampania</th>
                                    <th>Wybrana kreacja</th>
                                    <th>Algorytm i tryb</th>
                                    <th>Czas decyzji algorytmu</th>
                                    <th>Kontekst użytkownika</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.decisions.length === 0 ? (
                                    <tr>
                                        <td colSpan={7} style={{ color: '#667085' }}>
                                            Brak zarejestrowanych decyzji dla wybranych filtrów.
                                        </td>
                                    </tr>
                                ) : (
                                    data.decisions.map((rec) => {
                                        const ctx = parseContext(rec.user_context);
                                        return (
                                            <tr key={rec.id}>
                                                <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                                                    {new Date(rec.created_at).toLocaleString('pl-PL')}
                                                </td>
                                                <td>{rec.campaign_name}</td>
                                                <td>
                                                    {rec.image_url ? (
                                                        <img src={rec.image_url} alt="Wybrana kreacja" className="admin-thumb admin-thumb-md" />
                                                    ) : (
                                                        <span style={{ color: '#667085', fontSize: '0.82rem' }}>Brak podglądu</span>
                                                    )}
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                                                        <span style={{ fontWeight: 600, fontSize: '0.84rem', color: '#1e293b' }}>
                                                            {formatAlgorithmName(rec.algorithm)}
                                                        </span>
                                                        <span className={`admin-badge ${rec.decision_mode === 'exploitation' ? 'is-blue' : ''}`}>
                                                            {rec.decision_mode === 'exploitation' ? 'Eksploatacja' : 'Eksploracja'}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td style={{ whiteSpace: 'nowrap' }}>
                                                    {Number(rec.latency_ms || 0).toFixed(2)} ms
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                        {ctx.age_group && <span className="admin-badge">{featureLabels[ctx.age_group] || ctx.age_group}</span>}
                                                        {ctx.device && <span className="admin-badge">{featureLabels[ctx.device] || ctx.device}</span>}
                                                        {Array.isArray(ctx.interests) &&
                                                            ctx.interests.map((item) => (
                                                                <span key={item} className="admin-badge">{featureLabels[item] || item}</span>
                                                            ))}
                                                    </div>
                                                </td>
                                                <td>
                                                    {rec.clicked ? (
                                                        <span className="admin-badge is-green">Kliknięto</span>
                                                    ) : (
                                                        <span className="admin-badge">Tylko wyświetlenie</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
