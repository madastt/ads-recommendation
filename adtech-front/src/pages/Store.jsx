import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import { formatAlgorithmName } from '../utils/algorithms';

const publicApi = axios.create({ baseURL: '/api/v1' });

const USER_PROFILES = [
    {
        id: 'technology',
        label: 'Technologiczny (18–25 lat)',
        age_group: '18-25',
        interests: ['electronics', 'gaming'],
    },
    {
        id: 'active',
        label: 'Aktywny (26–35 lat)',
        age_group: '26-35',
        interests: ['sport', 'fashion'],
    },
    {
        id: 'reader',
        label: 'Czytelniczy (50+ lat)',
        age_group: '50+',
        interests: ['books'],
    },
];

const getDeviceType = () => {
    const width = window.innerWidth;
    if (width < 768) return 'mobile';
    if (width < 1024) return 'tablet';
    return 'desktop';
};

const DEVICE_LABELS = {
    mobile: 'Telefon',
    tablet: 'Tablet',
    desktop: 'Komputer',
};

export default function Store() {
    const [ad, setAd] = useState(null);
    const [decisionId, setDecisionId] = useState('');
    const [debugInfo, setDebugInfo] = useState(null);
    const [showInspector, setShowInspector] = useState(true);
    const [loading, setLoading] = useState(true);
    const [clickToast, setClickToast] = useState('');

    const [profileId, setProfileId] = useState('technology');
    const [deviceType, setDeviceType] = useState(getDeviceType());
    const [adUserContext, setAdUserContext] = useState('');
    const [featureLabels, setFeatureLabels] = useState({});

    useEffect(() => {
        publicApi.get('/public/context-features')
            .then((res) => {
                const map = {};
                (res.data?.items || []).forEach((item) => {
                    map[item.feature_key] = item.label;
                });
                setFeatureLabels(map);
            })
            .catch(() => {});
    }, []);

    const formatFeatureName = (rawName) => {
        if (rawName === 'bias') return 'Bias';
        const [prefix, key] = rawName.split(':');
        const label = featureLabels[key] || key;
        if (prefix === 'age') return `Wiek: ${label}`;
        if (prefix === 'device') return `Urządzenie: ${label}`;
        if (prefix === 'interest') return `Zainteresowanie: ${label}`;
        return rawName;
    };

    const loadRequestRef = useRef(0);
    const loadStoreAdRef = useRef(null);

    const selectedProfile =
        USER_PROFILES.find((profile) => profile.id === profileId) ||
        USER_PROFILES[0];

    const userContext = useMemo(() => ({
        source: 'store',
        age_group: selectedProfile.age_group,
        interests: selectedProfile.interests,
        device: deviceType,
    }), [selectedProfile, deviceType]);

    const userContextJson = useMemo(
        () => JSON.stringify(userContext),
        [userContext]
    );

    useEffect(() => {
        const handleResize = () => {
            setDeviceType(getDeviceType());
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const loadStoreAd = useCallback(async () => {
        const requestId = ++loadRequestRef.current;
        setLoading(true);
        setClickToast('');

        try {
            const activeCampaignRes = await publicApi.get('/public/campaigns/active');
            const activeCampaignId = activeCampaignRes.data.id;

            const params = new URLSearchParams();
            params.set('device', userContext.device);
            params.set('age_group', userContext.age_group);
            params.set('debug', 'true');

            userContext.interests.forEach((interest) => {
                params.append('interests', interest);
            });

            const response = await publicApi.get(
                `/public/campaigns/${activeCampaignId}/ads?${params.toString()}`
            );

            if (requestId !== loadRequestRef.current) return;

            const payload = response.data || {};
            const selectedAd = payload.ad || null;
            const currentDecisionId = payload.decision_id || selectedAd?.decision_id || '';

            if (selectedAd) {
                setAd(selectedAd);
                setDecisionId(currentDecisionId);
                setDebugInfo(payload.debug || null);
                setAdUserContext(userContextJson);

                try {
                    await publicApi.post('/events', {
                        ad_id: selectedAd.id,
                        event_type: 'impression',
                        user_context: userContextJson,
                        decision_id: currentDecisionId,
                    });
                } catch (err) {
                    console.error('Nie udało się zalogować wyświetlenia:', err);
                }
            } else {
                setAd(null);
                setDecisionId('');
                setDebugInfo(null);
                setAdUserContext('');
            }
        } catch (err) {
            if (requestId !== loadRequestRef.current) return;
            console.error('Brak dostępnych reklam lub błąd konfiguracji sklepu.', err);
            setAd(null);
            setDecisionId('');
            setDebugInfo(null);
            setAdUserContext('');
        } finally {
            if (requestId === loadRequestRef.current) {
                setLoading(false);
            }
        }
    }, [userContext, userContextJson]);

    useEffect(() => {
        loadStoreAdRef.current = loadStoreAd;
        loadStoreAd();
    }, [loadStoreAd]);

    useEffect(() => {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/api/v1/ws`);

        ws.onmessage = (event) => {
            try {
                const msg = JSON.parse(event.data);
                if (
                    msg.type === 'campaign_created' ||
                    msg.type === 'ad_created' ||
                    msg.type === 'ad_deleted' ||
                    msg.type === 'campaign_archived'
                ) {
                    loadStoreAdRef.current?.();
                }
            } catch (err) {
                console.error('Błąd odczytu WebSocket:', err);
            }
        };

        return () => ws.close();
    }, []);

    const handleAdClick = async (e) => {
        if (e?.preventDefault) e.preventDefault();
        if (!ad || !adUserContext) return;

        try {
            await publicApi.post('/events', {
                ad_id: ad.id,
                event_type: 'click',
                user_context: adUserContext,
                decision_id: decisionId,
            });

            setClickToast('Zarejestrowano kliknięcie (nagroda r = 1 wysłana do silnika MAB).');
        } catch (err) {
            console.error('Nie udało się wysłać zdarzenia click:', err);
            setClickToast('Błąd rejestracji kliknięcia.');
        }
    };

    return (
        <div
            style={{
                fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
                background: '#f5f7fb',
                minHeight: '100vh',
                padding: '20px',
                color: '#172033',
            }}
        >
            <header
                style={{
                    background: '#172033',
                    color: 'white',
                    padding: '14px 24px',
                    borderRadius: '12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <h1 style={{ margin: 0, fontSize: '1.35rem' }}>SuperStore e-Commerce</h1>
                    <span style={{ color: '#94a3b8', fontSize: '0.85rem' }}>Środowisko demonstracyjne</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => loadStoreAd()}
                        disabled={loading}
                        style={{
                            padding: '8px 14px',
                            borderRadius: '8px',
                            border: '1px solid #334155',
                            background: '#2563eb',
                            color: '#fff',
                            fontWeight: 650,
                            cursor: 'pointer',
                        }}
                    >
                        Nowa decyzja
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowInspector((prev) => !prev)}
                        style={{
                            padding: '8px 14px',
                            borderRadius: '8px',
                            border: '1px solid #475569',
                            background: showInspector ? '#0f766e' : '#334155',
                            color: '#fff',
                            fontWeight: 650,
                            cursor: 'pointer',
                        }}
                    >
                        Inspektor MAB: {showInspector ? 'WŁ.' : 'WYŁ.'}
                    </button>
                </div>
            </header>

            <section
                style={{
                    margin: '18px 0',
                    padding: '16px 20px',
                    background: 'white',
                    borderRadius: '12px',
                    border: '1px solid #e5eaf2',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '16px',
                }}
            >
                <div>
                    <label
                        htmlFor="store-profile"
                        style={{ display: 'block', marginBottom: '6px', fontWeight: 700, fontSize: '0.88rem' }}
                    >
                        Profil odwiedzającego (symulacja kontekstu):
                    </label>
                    <select
                        id="store-profile"
                        value={profileId}
                        onChange={(e) => setProfileId(e.target.value)}
                        style={{
                            padding: '9px 12px',
                            border: '1px solid #cbd5e1',
                            borderRadius: '8px',
                            width: '100%',
                            minWidth: '280px',
                            maxWidth: '380px',
                            fontSize: '0.92rem',
                        }}
                    >
                        {USER_PROFILES.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                                {profile.label}
                            </option>
                        ))}
                    </select>
                </div>

                <div style={{ color: '#475569', fontSize: '0.9rem' }}>
                    <div>
                        <strong>Zainteresowania:</strong>{' '}
                        {selectedProfile.interests.map((k) => featureLabels[k] || k).join(', ')}
                    </div>
                    <div>
                        <strong>Wykryte urządzenie (szerokość okna):</strong> {DEVICE_LABELS[deviceType]} ({window.innerWidth}px)
                    </div>
                </div>
            </section>

            <div
                style={{
                    margin: '18px 0',
                    background: 'white',
                    padding: '18px',
                    borderRadius: '12px',
                    border: '1px solid #e5eaf2',
                    textAlign: 'center',
                }}
            >
                {loading ? (
                    <p style={{ color: '#64748b', margin: '24px 0' }}>Pobieranie dopasowanej oferty z silnika MAB...</p>
                ) : ad ? (
                    <div onClick={handleAdClick} style={{ display: 'block', cursor: 'pointer' }}>
                        <div
                            style={{
                                maxWidth: '728px',
                                height: '200px',
                                margin: '0 auto',
                                overflow: 'hidden',
                                background: '#ffffff',
                                borderRadius: '8px',
                            }}
                        >
                            <img
                                src={ad.image_url}
                                alt="Sponsorowana oferta"
                                style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'contain',
                                    display: 'block',
                                }}
                            />
                        </div>

                        <small style={{ color: '#94a3b8', display: 'block', marginTop: '8px' }}>
                            Reklama sponsorowana — kliknij baner, aby wysłać nagrodę (click) do algorytmu
                        </small>
                    </div>
                ) : (
                    <p style={{ color: '#64748b', margin: '12px 0' }}>
                        [Brak aktywnej kampanii lub kreacji reklamowych do wyświetlenia]
                    </p>
                )}

                {clickToast && (
                    <div
                        style={{
                            marginTop: '12px',
                            display: 'inline-block',
                            padding: '8px 14px',
                            borderRadius: '8px',
                            background: '#dcfce7',
                            color: '#166534',
                            fontWeight: 600,
                            fontSize: '0.88rem',
                        }}
                    >
                        {clickToast}
                    </div>
                )}
            </div>

            {showInspector && debugInfo && (
                <section
                    style={{
                        margin: '18px 0',
                        padding: '20px',
                        background: '#0f172a',
                        color: '#f8fafc',
                        borderRadius: '12px',
                        boxShadow: '0 6px 20px rgba(15, 23, 42, 0.14)',
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '10px',
                            marginBottom: '16px',
                            paddingBottom: '12px',
                            borderBottom: '1px solid #334155',
                        }}
                    >
                        <h2 style={{ margin: 0, fontSize: '1.1rem', color: '#f8fafc' }}>
                            Inspektor decyzji MAB (Nakładka diagnostyczna)
                        </h2>

                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                            <span
                                style={{
                                    padding: '4px 10px',
                                    borderRadius: '999px',
                                    background: '#1e3a8a',
                                    border: '1px solid #3b82f6',
                                    color: '#dbeafe',
                                    fontSize: '0.8rem',
                                    fontWeight: 600,
                                }}
                            >
                                Algorytm: {formatAlgorithmName(debugInfo.algorithm)}
                            </span>
                            <span
                                style={{
                                    padding: '4px 10px',
                                    borderRadius: '999px',
                                    background: debugInfo.decision_mode === 'exploitation' ? 'rgba(37, 99, 235, 0.22)' : '#1e293b',
                                    border: debugInfo.decision_mode === 'exploitation' ? '1px solid #60a5fa' : '1px solid #475569',
                                    color: debugInfo.decision_mode === 'exploitation' ? '#bfdbfe' : '#e2e8f0',
                                    fontSize: '0.8rem',
                                    fontWeight: 600,
                                }}
                            >
                                Tryb: {debugInfo.decision_mode === 'exploitation' ? 'Eksploatacja' : 'Eksploracja'}
                            </span>
                            <span
                                style={{
                                    padding: '4px 10px',
                                    borderRadius: '999px',
                                    background: '#1e293b',
                                    border: '1px solid #475569',
                                    color: '#cbd5e1',
                                    fontSize: '0.8rem',
                                }}
                            >
                                Silnik: {Number(debugInfo.compute_time_ms || 0).toFixed(2)} ms | Łącznie:{' '}
                                {Number(debugInfo.total_latency_ms || 0).toFixed(2)} ms
                            </span>
                        </div>
                    </div>

                    <div style={{ marginBottom: '16px' }}>
                        <div style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#94a3b8', marginBottom: '8px' }}>
                            Przekazany wektor cech kontekstowych xₜ
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                            {(debugInfo.context_vector || []).map((f) => (
                                <span
                                    key={f.name}
                                    style={{
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        fontSize: '0.78rem',
                                        background: f.value > 0 ? '#1e3a8a' : '#1e293b',
                                        color: f.value > 0 ? '#bfdbfe' : '#64748b',
                                        border: f.value > 0 ? '1px solid #3b82f6' : '1px solid #334155',
                                    }}
                                >
                                    {formatFeatureName(f.name)} = {f.value}
                                </span>
                            ))}
                        </div>
                    </div>

                    <div>
                        <div style={{ fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#94a3b8', marginBottom: '8px' }}>
                            Punktacja wszystkich kwalifikujących się kreacji ({(debugInfo.candidates || []).length})
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                                <thead>
                                    <tr style={{ borderBottom: '1px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                                        <th style={{ padding: '8px' }}>Kreacja</th>
                                        <th style={{ padding: '8px' }}>Estymowany CTR</th>
                                        <th style={{ padding: '8px' }}>Bonus niepewności</th>
                                        <th style={{ padding: '8px' }}>Wynik końcowy</th>
                                        <th style={{ padding: '8px' }}>Klik / Wyśw.</th>
                                        <th style={{ padding: '8px' }}>Status</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...(debugInfo.candidates || [])]
                                        .sort((a, b) => b.total_score - a.total_score)
                                        .map((cand) => (
                                            <tr
                                                key={cand.ad_id}
                                                style={{
                                                    borderBottom: '1px solid #1e293b',
                                                    background: cand.selected ? 'rgba(37, 99, 235, 0.16)' : 'transparent',
                                                }}
                                            >
                                                <td style={{ padding: '8px' }}>
                                                    {cand.image_url ? (
                                                        <img
                                                            src={cand.image_url}
                                                            alt="Podgląd kreacji"
                                                            style={{
                                                                width: '112px',
                                                                height: '68px',
                                                                objectFit: 'cover',
                                                                borderRadius: '6px',
                                                                border: '1px solid #334155',
                                                                display: 'block',
                                                            }}
                                                        />
                                                    ) : (
                                                        <span style={{ color: '#64748b', fontSize: '0.8rem' }}>Brak podglądu</span>
                                                    )}
                                                </td>
                                                <td style={{ padding: '8px' }}>{(cand.expected_reward * 100).toFixed(2)}%</td>
                                                <td style={{ padding: '8px' }}>+{(cand.uncertainty * 100).toFixed(2)}%</td>
                                                <td style={{ padding: '8px', fontWeight: 700, color: '#93c5fd' }}>
                                                    {(cand.total_score * 100).toFixed(2)}%
                                                </td>
                                                <td style={{ padding: '8px' }}>{cand.clicks} / {cand.impressions}</td>
                                                <td style={{ padding: '8px' }}>
                                                    {cand.selected ? (
                                                        <span
                                                            style={{
                                                                padding: '3px 9px',
                                                                borderRadius: '999px',
                                                                background: 'rgba(22, 163, 74, 0.2)',
                                                                border: '1px solid rgba(34, 197, 94, 0.45)',
                                                                color: '#86efac',
                                                                fontSize: '0.75rem',
                                                                fontWeight: 600,
                                                            }}
                                                        >
                                                            Wybrana
                                                        </span>
                                                    ) : (
                                                        <span style={{ color: '#64748b', fontSize: '0.78rem' }}>Odrzucona</span>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </section>
            )}

            <main style={{ marginTop: '28px' }}>
                <h2 style={{ marginBottom: '16px' }}>Polecane produkty dla Ciebie</h2>

                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                        gap: '20px',
                    }}
                >
                    {[1, 2, 3, 4].map((i) => (
                        <div
                            key={i}
                            style={{
                                background: 'white',
                                padding: '15px',
                                borderRadius: '10px',
                                border: '1px solid #e5eaf2',
                            }}
                        >
                            <div
                                style={{
                                    height: '140px',
                                    background: '#f1f5f9',
                                    borderRadius: '6px',
                                    marginBottom: '10px',
                                }}
                            />
                            <h3 style={{ margin: '0 0 6px' }}>Przykładowy Produkt {i}</h3>
                            <p style={{ color: '#64748b', margin: 0, fontSize: '0.88rem' }}>
                                Doskonała jakość w inżynierskiej cenie.
                            </p>
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    marginTop: '14px',
                                }}
                            >
                                <strong>{99 + i},00 PLN</strong>
                                <button
                                    type="button"
                                    style={{
                                        padding: '6px 12px',
                                        background: '#16a34a',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        fontWeight: 600,
                                    }}
                                >
                                    Kup teraz
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            </main>
        </div>
    );
}
