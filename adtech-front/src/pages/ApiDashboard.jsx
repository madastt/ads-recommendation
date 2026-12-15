import { useState, useEffect } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { apiClient } from '../api/client';

export default function ApiDashboard() {
    const [stats, setStats] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => {
        const fetchStats = async () => {
            try {
                const res = await apiClient.get('/admin/stats/api');
                setStats(res.data);
                setError('');
            } catch (err) {
                console.error('Błąd pobierania statystyk:', err);
                setError('Nie udało się pobrać statystyk API.');
            }
        };

        fetchStats();
        const interval = setInterval(fetchStats, 5000);
        return () => clearInterval(interval);
    }, []);

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Obserwowalność API</h1>
                    <p>Monitorowanie obciążenia, liczby żądań oraz średniego czasu odpowiedzi serwera REST API (odświeżanie co 5 s).</p>
                </div>
            </div>

            {error && <div className="admin-alert is-error">{error}</div>}

            {!stats ? (
                <div className="admin-card">Ładowanie statystyk API...</div>
            ) : (
                <>
                    <div className="admin-kpi-grid">
                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Suma zapytań API</div>
                            <div className="admin-kpi-value">{stats.total_requests}</div>
                            <div className="admin-kpi-sub">Wszystkie zarejestrowane wywołania</div>
                        </div>

                        <div className="admin-kpi-card">
                            <div className="admin-kpi-label">Średni czas przetwarzania</div>
                            <div className={`admin-kpi-value ${stats.avg_latency_ms > 100 ? 'is-warning' : ''}`}>
                                {stats.avg_latency_ms} ms
                            </div>
                            <div className="admin-kpi-sub">
                                {stats.avg_latency_ms > 100
                                    ? 'Podwyższona latencja odpowiedzi HTTP (> 100 ms)'
                                    : 'Średnia latencja odpowiedzi HTTP'}
                            </div>
                        </div>
                    </div>

                    <div className="admin-card">
                        <h2>Najbardziej obciążone punkty końcowe (Top 5)</h2>
                        {!stats.top_endpoints || stats.top_endpoints.length === 0 ? (
                            <p style={{ color: '#667085' }}>Brak zarejestrowanych wywołań endpointów.</p>
                        ) : (
                            <div style={{ height: '320px', width: '100%' }}>
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart
                                        data={stats.top_endpoints}
                                        layout="vertical"
                                        margin={{ top: 8, right: 30, left: 20, bottom: 8 }}
                                    >
                                        <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf2" />
                                        <XAxis type="number" />
                                        <YAxis dataKey="path" type="category" width={220} tick={{ fontSize: 12 }} />
                                        <Tooltip />
                                        <Bar dataKey="calls" fill="#2563eb" name="Liczba wywołań" radius={[0, 6, 6, 0]} />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
