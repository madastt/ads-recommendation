import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import { formatAlgorithmName } from '../utils/algorithms';

const ALGORITHMS = [
    {
        id: 'linucb',
        name: 'LinUCB',
        desc: 'Regresja grzbietowa uwzględniająca cechy użytkownika (wiek, urządzenie, zainteresowania) oraz bonus niepewności sterowany parametrem α.',
    },
    {
        id: 'ucb',
        name: 'UCB1',
        desc: 'Optymizm w obliczu niepewności: równoważy historyczny CTR kreacji z członem eksploracyjnym skalowanym parametrem c.',
    },
    {
        id: 'thompson_sampling',
        name: 'Thompson Sampling',
        desc: 'Utrzymuje dla każdej kreacji rozkład Beta(α, β) i losuje próbne prawdopodobieństwo kliknięcia z rozkładu a posteriori.',
    },
    {
        id: 'epsilon_greedy',
        name: 'Epsilon-Greedy',
        desc: 'Z prawdopodobieństwem 1−ε wybiera kreację o najwyższym CTR, a z prawdopodobieństwem ε eksploruje losową kreację.',
    },
    {
        id: 'random',
        name: 'Random',
        desc: 'Równomierny losowy podział ruchu między dostępne kreacje — punkt odniesienia do oceny skuteczności algorytmów MAB.',
    },
];

export default function MabConfigPage() {
    const [config, setConfig] = useState(null);
    const [savedConfig, setSavedConfig] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [resetting, setResetting] = useState(false);
    const [keepWarmStart, setKeepWarmStart] = useState(false);
    const [clearEvents, setClearEvents] = useState(false);
    const [statusMsg, setStatusMsg] = useState(null);

    const fetchConfig = async () => {
        setLoading(true);
        try {
            const res = await apiClient.get('/admin/mab/config');
            setConfig(res.data);
            setSavedConfig(res.data);
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Nie udało się pobrać konfiguracji MAB.' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchConfig();
    }, []);

    const handleSave = async (e) => {
        e.preventDefault();
        if (!config) return;
        setSaving(true);
        setStatusMsg(null);
        try {
            const res = await apiClient.put('/admin/mab/config', {
                algorithm: config.algorithm,
                alpha: Number(config.alpha),
                epsilon: Number(config.epsilon),
                ucb_c: Number(config.ucb_c),
                warm_start_weight: Number(config.warm_start_weight),
                use_warm_start: Boolean(config.use_warm_start),
            });
            setConfig(res.data);
            setSavedConfig(res.data);
            setStatusMsg({
                type: 'success',
                text: `Zapisano konfigurację. Aktywny algorytm: ${formatAlgorithmName(res.data.algorithm)}.`,
            });
        } catch (err) {
            setStatusMsg({
                type: 'error',
                text: err.response?.data || 'Błąd zapisu konfiguracji silnika MAB.',
            });
        } finally {
            setSaving(false);
        }
    };

    const handleReset = async () => {
        const confirmText = clearEvents
            ? 'Czy na pewno chcesz wyzerować wagi modelu ORAZ usunąć całą historię zdarzeń i decyzji z bazy danych?'
            : 'Czy na pewno chcesz zresetować wyuczone wagi modelu MAB (symulacja zimnego startu)?';

        if (!window.confirm(confirmText)) return;

        setResetting(true);
        setStatusMsg(null);
        try {
            const res = await apiClient.post('/admin/mab/reset', {
                keep_warm_start: keepWarmStart,
                clear_events: clearEvents,
            });
            setStatusMsg({ type: 'success', text: res.data?.message || 'Zresetowano wagi modelu.' });
            await fetchConfig();
        } catch (err) {
            setStatusMsg({
                type: 'error',
                text: err.response?.data || 'Nie udało się zresetować wag modelu.',
            });
        } finally {
            setResetting(false);
        }
    };

    if (loading || !config) {
        return (
            <div className="admin-page">
                <div className="admin-card">Ładowanie konfiguracji silnika MAB...</div>
            </div>
        );
    }

    const isLinUcb = config.algorithm === 'linucb';
    const isEpsGreedy = config.algorithm === 'epsilon_greedy';
    const isUcb = config.algorithm === 'ucb';
    const hasNoTunableParams = !isLinUcb && !isEpsGreedy && !isUcb;

    const activeSavedAlgorithm = savedConfig?.algorithm || config.algorithm;
    const hasUnsavedChanges = Boolean(
        savedConfig && (
            config.algorithm !== savedConfig.algorithm ||
            Number(config.alpha) !== Number(savedConfig.alpha) ||
            Number(config.epsilon) !== Number(savedConfig.epsilon) ||
            Number(config.ucb_c) !== Number(savedConfig.ucb_c) ||
            Number(config.warm_start_weight) !== Number(savedConfig.warm_start_weight) ||
            Boolean(config.use_warm_start) !== Boolean(savedConfig.use_warm_start)
        )
    );

    const paramCardStyle = (active) => ({
        padding: '14px',
        borderRadius: '10px',
        background: active ? '#f0f7ff' : '#f8fafc',
        border: active ? '1px solid #bfdbfe' : '1px solid #e5eaf2',
        opacity: active ? 1 : 0.45,
        filter: active ? 'none' : 'grayscale(100%)',
        transition: 'opacity 150ms ease, background-color 150ms ease, border-color 150ms ease',
    });

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Konfigurator silnika decyzyjnego MAB</h1>
                    <p>Przełączaj aktywny algorytm optymalizacji, dostrajaj hiperparametry eksploracji i testuj problem zimnego startu bez ingerencji w kod.</p>
                </div>
                <span
                    className={`admin-badge ${hasUnsavedChanges ? 'is-amber' : 'is-blue'}`}
                    style={{ fontSize: '0.85rem', padding: '6px 12px' }}
                >
                    Aktywny: {formatAlgorithmName(activeSavedAlgorithm)}
                    {hasUnsavedChanges ? ' · niezapisane zmiany' : ''}
                </span>
            </div>

            {statusMsg && (
                <div className={`admin-alert ${statusMsg.type === 'success' ? 'is-success' : 'is-error'}`}>
                    {statusMsg.text}
                </div>
            )}

            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div className="admin-card">
                    <h2>1. Wybór aktywnej strategii optymalizacji</h2>
                    <div className="mab-algo-grid">
                        {ALGORITHMS.map((algo) => {
                            const selected = config.algorithm === algo.id;
                            return (
                                <label
                                    key={algo.id}
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '8px',
                                        padding: '14px 16px',
                                        borderRadius: '10px',
                                        border: selected ? '2px solid #2563eb' : '1px solid #e5eaf2',
                                        background: selected ? '#eff6ff' : '#ffffff',
                                        cursor: 'pointer',
                                        transition: 'border-color 140ms ease, background-color 140ms ease',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <input
                                            type="radio"
                                            name="algorithm"
                                            value={algo.id}
                                            checked={selected}
                                            onChange={() => setConfig({ ...config, algorithm: algo.id })}
                                        />
                                        <strong style={{ fontSize: '0.94rem' }}>{algo.name}</strong>
                                    </div>
                                    <p style={{ margin: 0, fontSize: '0.82rem', color: '#475569' }}>{algo.desc}</p>
                                </label>
                            );
                        })}
                    </div>
                </div>

                <div className="admin-card">
                    <h2>2. Hiperparametry algorytmów</h2>
                    {hasNoTunableParams && (
                        <p style={{ margin: '0 0 14px', fontSize: '0.86rem', color: '#667085' }}>
                            Wybrana strategia ({formatAlgorithmName(config.algorithm)}) nie wymaga ręcznego strojenia hiperparametrów — poniższe kontrolki dotyczą pozostałych algorytmów.
                        </p>
                    )}
                    <div className="mab-params-grid">
                        <div style={paramCardStyle(isLinUcb)}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                                <label htmlFor="param-alpha" style={{ fontWeight: 700 }}>LinUCB: współczynnik eksploracji (α)</label>
                                <strong>{Number(config.alpha).toFixed(2)}</strong>
                            </div>
                            <input
                                id="param-alpha"
                                type="range"
                                min="0"
                                max="3"
                                step="0.05"
                                value={config.alpha}
                                disabled={!isLinUcb}
                                onChange={(e) => setConfig({ ...config, alpha: parseFloat(e.target.value) })}
                                style={{ width: '100%', cursor: isLinUcb ? 'pointer' : 'not-allowed' }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: '#667085' }}>
                                <span>0.0 (czysta eksploatacja)</span>
                                <span>3.0 (silna eksploracja)</span>
                            </div>
                        </div>

                        <div style={paramCardStyle(isLinUcb)}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                                <label htmlFor="param-warm" style={{ fontWeight: 700 }}>LinUCB: waga warm-startu</label>
                                <strong>{Number(config.warm_start_weight).toFixed(2)}</strong>
                            </div>
                            <input
                                id="param-warm"
                                type="range"
                                min="0"
                                max="1.5"
                                step="0.05"
                                value={config.warm_start_weight}
                                disabled={!isLinUcb || !config.use_warm_start}
                                onChange={(e) => setConfig({ ...config, warm_start_weight: parseFloat(e.target.value) })}
                                style={{ width: '100%', cursor: isLinUcb && config.use_warm_start ? 'pointer' : 'not-allowed' }}
                            />
                            <label
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    marginTop: '8px',
                                    fontSize: '0.84rem',
                                    cursor: isLinUcb ? 'pointer' : 'not-allowed',
                                }}
                            >
                                <input
                                    type="checkbox"
                                    checked={Boolean(config.use_warm_start)}
                                    disabled={!isLinUcb}
                                    onChange={(e) => setConfig({ ...config, use_warm_start: e.target.checked })}
                                />
                                <span>Włącz inicjalizację warm-start na podstawie cech kreacji</span>
                            </label>
                        </div>

                        <div style={paramCardStyle(isUcb)}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                                <label htmlFor="param-ucbc" style={{ fontWeight: 700 }}>UCB1: stała eksploracji (c)</label>
                                <strong>{Number(config.ucb_c).toFixed(2)}</strong>
                            </div>
                            <input
                                id="param-ucbc"
                                type="range"
                                min="0"
                                max="3"
                                step="0.05"
                                value={config.ucb_c}
                                disabled={!isUcb}
                                onChange={(e) => setConfig({ ...config, ucb_c: parseFloat(e.target.value) })}
                                style={{ width: '100%', cursor: isUcb ? 'pointer' : 'not-allowed' }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: '#667085' }}>
                                <span>0.0</span>
                                <span>3.0</span>
                            </div>
                        </div>

                        <div style={paramCardStyle(isEpsGreedy)}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                                <label htmlFor="param-epsilon" style={{ fontWeight: 700 }}>Epsilon-Greedy: współczynnik ε</label>
                                <strong>{(Number(config.epsilon) * 100).toFixed(0)}% ({Number(config.epsilon).toFixed(2)})</strong>
                            </div>
                            <input
                                id="param-epsilon"
                                type="range"
                                min="0"
                                max="1"
                                step="0.01"
                                value={config.epsilon}
                                disabled={!isEpsGreedy}
                                onChange={(e) => setConfig({ ...config, epsilon: parseFloat(e.target.value) })}
                                style={{ width: '100%', cursor: isEpsGreedy ? 'pointer' : 'not-allowed' }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: '#667085' }}>
                                <span>0% (zachłanny)</span>
                                <span>100% (losowy)</span>
                            </div>
                        </div>
                    </div>

                    <div style={{ marginTop: '18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                        <span style={{ fontSize: '0.82rem', color: '#667085' }}>
                            Ostatnia zmiana: {config.updated_at ? new Date(config.updated_at).toLocaleString('pl-PL') : '—'}
                        </span>
                        <button type="submit" className="admin-btn" disabled={saving}>
                            {saving ? 'Zapisywanie...' : 'Zapisz konfigurację silnika'}
                        </button>
                    </div>
                </div>
            </form>

            <div className="admin-card" style={{ borderColor: '#fecaca' }}>
                <h2 style={{ color: '#991b1b' }}>3. Reset stanu wiedzy modelu</h2>
                <p style={{ margin: '0 0 14px', color: '#475569', fontSize: '0.9rem' }}>
                    Wyzerowanie wyuczonych macierzy wiedzy (LinUCB) oraz liczników prób i sukcesów pozostałych strategii.
                    {config.model_reset_at && (
                        <> Ostatni reset: <strong>{new Date(config.model_reset_at).toLocaleString('pl-PL')}</strong>.</>
                    )}
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={keepWarmStart}
                            onChange={(e) => setKeepWarmStart(e.target.checked)}
                        />
                        <span>Zachowaj wstępne wagi warm-start z cech kreacji (odznacz, aby uruchomić czysty zimny start)</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', color: '#991b1b' }}>
                        <input
                            type="checkbox"
                            checked={clearEvents}
                            onChange={(e) => setClearEvents(e.target.checked)}
                        />
                        <span>Wyczyść również historyczne rekordy z tabel <code>events</code> oraz <code>ad_decisions</code> w PostgreSQL</span>
                    </label>
                </div>

                <button
                    type="button"
                    className="admin-btn admin-btn-danger"
                    onClick={handleReset}
                    disabled={resetting}
                >
                    {resetting ? 'Resetowanie...' : 'Resetuj wyuczone wagi modelu'}
                </button>
            </div>
        </div>
    );
}
