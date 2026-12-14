import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../api/client';
import './Dashboard.css';

const DEFAULT_AGE_GROUPS = [
    { feature_key: '18-25', label: '18-25 lat' },
    { feature_key: '26-35', label: '26-35 lat' },
    { feature_key: '36-50', label: '36-50 lat' },
    { feature_key: '50+', label: '50+ lat' },
];
const DEFAULT_DEVICES = [
    { feature_key: 'desktop', label: 'Komputer (Desktop)' },
    { feature_key: 'mobile', label: 'Telefon (Mobile)' },
    { feature_key: 'tablet', label: 'Tablet' },
];
const DEFAULT_INTERESTS = [
    { feature_key: 'electronics', label: 'Elektronika' },
    { feature_key: 'gaming', label: 'Gry i hobby' },
    { feature_key: 'fashion', label: 'Moda' },
    { feature_key: 'books', label: 'Książki' },
    { feature_key: 'sport', label: 'Sport' },
];

const INTEREST_LABELS = {
    electronics: 'Elektronika',
    gaming: 'Gry i hobby',
    fashion: 'Moda',
    books: 'Książki',
    travel: 'Podróż',
    sport: 'Sport',
};

const DEVICE_LABELS = {
    desktop: 'Komputer',
    mobile: 'Telefon',
    tablet: 'Tablet',
    Nieznany: 'Nieznane',
};

const getErrorMessage = (error) => {
    const data = error?.response?.data;
    if (typeof data === 'string') return data;
    if (data?.message) return data.message;
    if (data?.error) return data.error;
    return error?.message || 'Nieznany błąd.';
};

const formatForInput = (isoString) => {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
};

const toISOStringOrThrow = (value) => {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) {
        throw new Error('Podaj poprawną datę.');
    }
    return date.toISOString();
};

const validateCampaignDates = (startDate, endDate) => {
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (
        !startDate || !endDate ||
        Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())
    ) {
        throw new Error('Podaj poprawne daty rozpoczęcia i zakończenia kampanii.');
    }
    if (end <= start) {
        throw new Error('Data zakończenia musi być późniejsza niż data rozpoczęcia.');
    }
};

const parseAdFeatures = (rawFeatures) => {
    if (!rawFeatures) return null;
    try {
        const parsed = typeof rawFeatures === 'string' ? JSON.parse(rawFeatures) : rawFeatures;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed;
        }
    } catch {
        return null;
    }
    return null;
};

export default function Dashboard() {
    const [campaigns, setCampaigns] = useState([]);
    const [selectedCampaign, setSelectedCampaign] = useState(null);
    const [ads, setAds] = useState([]);
    const [stats, setStats] = useState({});
    const [campaignsLoading, setCampaignsLoading] = useState(true);
    const [campaignsError, setCampaignsError] = useState('');
    const [showArchivedCampaigns, setShowArchivedCampaigns] = useState(false);
    const [detailsError, setDetailsError] = useState('');
    const [brokenImages, setBrokenImages] = useState({});
    const [selectedAdForStats, setSelectedAdForStats] = useState(null);
    const [adClickStats, setAdClickStats] = useState(null);
    const [adClickStatsLoading, setAdClickStatsLoading] = useState(false);
    const [adClickStatsError, setAdClickStatsError] = useState('');
    const [featureDict, setFeatureDict] = useState({
        age_groups: DEFAULT_AGE_GROUPS,
        devices: DEFAULT_DEVICES,
        interests: DEFAULT_INTERESTS,
    });

    const dynamicInterestLabels = {
        ...INTEREST_LABELS,
        ...Object.fromEntries(featureDict.interests.map((f) => [f.feature_key, f.label])),
    };
    const dynamicDeviceLabels = {
        ...DEVICE_LABELS,
        ...Object.fromEntries(featureDict.devices.map((f) => [f.feature_key, f.label])),
    };

    const navigate = useNavigate();
    const wsRef = useRef(null);
    const fileInputRef = useRef(null);

    const [showCampaignForm, setShowCampaignForm] = useState(false);
    const [newCampaign, setNewCampaign] = useState({
        name: '', start_date: '', end_date: '',
    });
    const [showAdForm, setShowAdForm] = useState(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);

    const [adFormState, setAdFormState] = useState({
        target_age: ['18-25'],
        device: ['desktop'],
        interests: ['electronics'],
        image: null,
        previewUrl: '',
    });
    const [editingCampaign, setEditingCampaign] = useState(null);

    const selectedCampaignId = selectedCampaign?.id;
    const selectedCampaignArchived = selectedCampaign?.status === 'archived';
    const maxCtr = Math.max(0, ...ads.map((ad) => Number(stats[ad.id]?.ctr) || 0));
    const activeCampaigns = campaigns.filter((campaign) => campaign.status !== 'archived');
    const archivedCampaigns = campaigns.filter((campaign) => campaign.status === 'archived');

    const builtContextFeatures = {
        target_age: adFormState.target_age,
        device: adFormState.device,
        ...(adFormState.interests.length > 0 ? { interests: adFormState.interests } : {}),
    };

    const handleLogout = useCallback(() => {
        localStorage.removeItem('jwt_token');
        navigate('/login');
    }, [navigate]);

    const fetchCampaigns = useCallback(async () => {
        setCampaignsLoading(true);
        setCampaignsError('');

        try {
            const response = await apiClient.get('/campaigns');
            setCampaigns(response.data || []);
        } catch (error) {
            if (error.response?.status === 401) {
                handleLogout();
                return;
            }
            console.error('Błąd pobierania kampanii:', error);
            setCampaignsError('Nie udało się pobrać kampanii. Sprawdź połączenie z API.');
        } finally {
            setCampaignsLoading(false);
        }
    }, [handleLogout]);

    useEffect(() => {
        fetchCampaigns();
        apiClient.get('/public/context-features')
            .then((res) => {
                if (res.data) {
                    setFeatureDict({
                        age_groups: res.data.age_groups?.length ? res.data.age_groups : DEFAULT_AGE_GROUPS,
                        devices: res.data.devices?.length ? res.data.devices : DEFAULT_DEVICES,
                        interests: res.data.interests?.length ? res.data.interests : DEFAULT_INTERESTS,
                    });
                }
            })
            .catch(() => {});
    }, [fetchCampaigns]);

    useEffect(() => {
        return () => {
            if (adFormState.previewUrl) {
                URL.revokeObjectURL(adFormState.previewUrl);
            }
        };
    }, [adFormState.previewUrl]);

    useEffect(() => {
        if (!selectedCampaignId) {
            setAds([]);
            setStats({});
            setDetailsError('');
            return undefined;
        }

        let isCurrent = true;
        setAds([]);
        setStats({});
        setDetailsError('');
        setShowAdForm(false);

        const fetchDetails = async () => {
            try {
                const [adsResponse, statsResponse] = await Promise.all([
                    apiClient.get(`/campaigns/${selectedCampaignId}/ads`),
                    apiClient.get(`/campaigns/${selectedCampaignId}/stats`),
                ]);
                if (!isCurrent) return;

                setAds(adsResponse.data || []);
                const statsMap = {};
                (statsResponse.data || []).forEach((item) => {
                    statsMap[item.ad_id] = {
                        ...item,
                        impressions: Number(item.impressions) || 0,
                        clicks: Number(item.clicks) || 0,
                        ctr: Number(item.ctr) || 0,
                    };
                });
                setStats(statsMap);
            } catch (error) {
                if (!isCurrent) return;
                console.error('Błąd pobierania szczegółów kampanii:', error);
                setDetailsError('Nie udało się pobrać reklam lub statystyk tej kampanii.');
            }
        };

        fetchDetails();

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const websocket = new WebSocket(
            `${protocol}//${window.location.host}/api/v1/ws`
        );
        wsRef.current = websocket;

        websocket.onopen = () => console.log('Połączono ze strumieniem WebSocket');
        websocket.onerror = (error) => console.error('Błąd połączenia WebSocket:', error);
        websocket.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);
                if (message.type === 'simulation_completed') {
                    fetchDetails();
                    return;
                }
                if (message.type !== 'event' || !message.payload) return;

                const newEvent = message.payload;
                const adId = newEvent.ad_id;
                if (!adId) return;
                if (
                    newEvent.campaign_id &&
                    String(newEvent.campaign_id) !== String(selectedCampaignId)
                ) return;

                setStats((previousStats) => {
                    const current = previousStats[adId] || {
                        impressions: 0, clicks: 0, ctr: 0,
                    };
                    const impressions = Number(current.impressions || 0) +
                        (newEvent.event_type === 'impression' ? 1 : 0);
                    const clicks = Number(current.clicks || 0) +
                        (newEvent.event_type === 'click' ? 1 : 0);

                    return {
                        ...previousStats,
                        [adId]: {
                            ...current,
                            impressions,
                            clicks,
                            ctr: impressions > 0 ? clicks / impressions : 0,
                        },
                    };
                });
            } catch (error) {
                console.error('Nie udało się odczytać komunikatu WebSocket:', error);
            }
        };

        return () => {
            isCurrent = false;
            websocket.onmessage = null;
            websocket.close();
            if (wsRef.current === websocket) wsRef.current = null;
        };
    }, [selectedCampaignId]);

    const handleFileSelect = (file) => {
        if (!file) return;
        setAdFormState((prev) => {
            if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
            return {
                ...prev,
                image: file,
                previewUrl: URL.createObjectURL(file),
            };
        });
    };

    const toggleAdFormOption = (field, value) => {
        setAdFormState((prev) => {
            const exists = prev[field].includes(value);

            const updated = exists
                ? prev[field].filter((item) => item !== value)
                : [...prev[field], value];

            return {
                ...prev,
                [field]: updated,
            };
        });
    };

    const handleCreateCampaign = async (event) => {
        event.preventDefault();
        try {
            validateCampaignDates(newCampaign.start_date, newCampaign.end_date);
            const payload = {
                name: newCampaign.name.trim(),
                start_date: toISOStringOrThrow(newCampaign.start_date),
                end_date: toISOStringOrThrow(newCampaign.end_date),
            };
            if (!payload.name) throw new Error('Nazwa kampanii nie może być pusta.');

            await apiClient.post('/campaigns', payload);
            await fetchCampaigns();
            setShowCampaignForm(false);
            setNewCampaign({ name: '', start_date: '', end_date: '' });
        } catch (error) {
            alert(`Nie udało się utworzyć kampanii: ${getErrorMessage(error)}`);
        }
    };

    const handleUpdateCampaign = async (event) => {
        event.preventDefault();
        if (!editingCampaign) return;

        try {
            validateCampaignDates(editingCampaign.start_date, editingCampaign.end_date);
            const payload = {
                name: editingCampaign.name.trim(),
                start_date: toISOStringOrThrow(editingCampaign.start_date),
                end_date: toISOStringOrThrow(editingCampaign.end_date),
            };
            if (!payload.name) throw new Error('Nazwa kampanii nie może być pusta.');

            await apiClient.put(`/campaigns/${editingCampaign.id}`, payload);
            await fetchCampaigns();
            setSelectedCampaign((previous) =>
                previous?.id === editingCampaign.id ? { ...previous, ...payload } : previous
            );
            setEditingCampaign(null);
        } catch (error) {
            alert(`Nie udało się zaktualizować kampanii: ${getErrorMessage(error)}`);
        }
    };

    const handleCreateAd = async (event) => {
        event.preventDefault();
        if (!selectedCampaign) return alert('Wybierz kampanię z listy.');
        if (selectedCampaignArchived) {
            return alert('Nie można dodawać reklam do zarchiwizowanej kampanii.');
        }
        if (!adFormState.image) return alert('Wybierz plik graficzny.');

        try {
            const formData = new FormData();
            formData.append('campaign_id', selectedCampaign.id);
            formData.append('context_features', JSON.stringify(builtContextFeatures));
            formData.append('image', adFormState.image);
            await apiClient.post('/ads', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                },
            });

            const response = await apiClient.get(`/campaigns/${selectedCampaign.id}/ads`);
            setAds(response.data || []);
            setBrokenImages({});
            setShowAdForm(false);
            setAdFormState((prev) => {
                if (prev.previewUrl) URL.revokeObjectURL(prev.previewUrl);
                return { ...prev, image: null, previewUrl: '' };
            });
            if (fileInputRef.current) fileInputRef.current.value = '';
        } catch (error) {
            alert(`Nie udało się dodać reklamy: ${getErrorMessage(error)}`);
        }
    };

    const handleShowAdStats = async (ad) => {
        setSelectedAdForStats(ad);
        setAdClickStats(null);
        setAdClickStatsError('');
        setAdClickStatsLoading(true);

        try {
            const response = await apiClient.get(`/ads/${ad.id}/click-stats`);
            setAdClickStats(response.data);
        } catch (error) {
            console.error('Błąd pobierania szczegółowych statystyk:', error);
            setAdClickStatsError('Nie udało się pobrać szczegółowych statystyk reklamy.');
        } finally {
            setAdClickStatsLoading(false);
        }
    };

    const closeAdStats = () => {
        setSelectedAdForStats(null);
        setAdClickStats(null);
        setAdClickStatsError('');
    };

    const renderSegmentRows = (items, formatLabel) => {
        if (!items || items.length === 0) {
            return <p>Brak danych</p>;
        }

        return items.map((item) => (
            <div className="click-stats-row" key={item.label}>
                <span>{formatLabel(item.label)}</span>

                <strong>
                    {item.clicks} / {item.impressions}
                </strong>
            </div>
        ));
    };

    const handleDeleteAd = async (adId) => {
        const confirmed = window.confirm(
            'Czy na pewno chcesz usunąć ten baner? Spowoduje to również usunięcie jego statystyk.'
        );
        if (!confirmed) return;

        try {
            await apiClient.delete(`/ads/${adId}`);
            setAds((previous) => previous.filter((ad) => ad.id !== adId));
            setStats((previous) => {
                const updated = { ...previous };
                delete updated[adId];
                return updated;
            });
            setBrokenImages((previous) => {
                const updated = { ...previous };
                delete updated[adId];
                return updated;
            });
        } catch (error) {
            alert(`Nie udało się usunąć reklamy: ${getErrorMessage(error)}`);
        }
    };

    const handleArchiveCampaign = async (campaignId, event) => {
        event.stopPropagation();
        const confirmed = window.confirm(
            'Czy na pewno chcesz zarchiwizować tę kampanię? Zostanie wyłączona, ale zachowa swoje statystyki.'
        );
        if (!confirmed) return;

        try {
            await apiClient.delete(`/campaigns/${campaignId}`);
            setCampaigns((previous) => previous.map((campaign) =>
                campaign.id === campaignId ? { ...campaign, status: 'archived' } : campaign
            ));
            setSelectedCampaign((previous) =>
                previous?.id === campaignId ? { ...previous, status: 'archived' } : previous
            );
            if (selectedCampaignId === campaignId) setShowAdForm(false);
        } catch (error) {
            alert(`Nie udało się zarchiwizować kampanii: ${getErrorMessage(error)}`);
        }
    };

    const renderCampaign = (campaign) => {
        const isSelected = selectedCampaign?.id === campaign.id;
        const isArchived = campaign.status === 'archived';
        const displayStatus = getCampaignDisplayStatus(campaign);
        const isCurrentlyActive = displayStatus === 'Aktywna';
        const isEditing = editingCampaign?.id === campaign.id;

        return (
            <div className="campaign-card" key={campaign.id}>
                {isEditing ? (
                    <form className="form-card campaign-edit-form" onSubmit={handleUpdateCampaign}>
                        <div>
                            <label htmlFor={`campaign-name-${campaign.id}`}>Nazwa kampanii</label>
                            <input
                                id={`campaign-name-${campaign.id}`} type="text" required
                                value={editingCampaign.name}
                                onChange={(event) => setEditingCampaign({ ...editingCampaign, name: event.target.value })}
                            />
                        </div>
                        <div>
                            <label htmlFor={`campaign-start-${campaign.id}`}>Data rozpoczęcia</label>
                            <input
                                id={`campaign-start-${campaign.id}`} type="datetime-local" required
                                value={editingCampaign.start_date}
                                onChange={(event) => setEditingCampaign({ ...editingCampaign, start_date: event.target.value })}
                            />
                        </div>
                        <div>
                            <label htmlFor={`campaign-end-${campaign.id}`}>Data zakończenia</label>
                            <input
                                id={`campaign-end-${campaign.id}`} type="datetime-local" required
                                value={editingCampaign.end_date}
                                onChange={(event) => setEditingCampaign({ ...editingCampaign, end_date: event.target.value })}
                            />
                        </div>
                        <button type="submit" className="btn-submit">Zapisz zmiany</button>
                        <button type="button" className="btn-secondary" onClick={() => setEditingCampaign(null)}>
                            Anuluj
                        </button>
                    </form>
                ) : (
                    <div
                        className={`campaign-item ${isSelected ? 'is-selected' : ''} ${isArchived ? 'is-archived-item' : ''}`}
                        onClick={() => setSelectedCampaign(campaign)}
                    >
                        <div className="campaign-item-header">
                            <strong className="campaign-name" title={campaign.name}>{campaign.name}</strong>
                            <div className="campaign-actions">
                                {!isArchived && (
                                    <>
                                        <button
                                            type="button" className="btn-secondary btn-small"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                setEditingCampaign({
                                                    ...campaign,
                                                    start_date: formatForInput(campaign.start_date),
                                                    end_date: formatForInput(campaign.end_date),
                                                });
                                            }}
                                        >Edytuj</button>
                                        <button
                                            type="button" className="btn-secondary btn-small"
                                            onClick={(event) => handleArchiveCampaign(campaign.id, event)}
                                        >Archiwizuj</button>
                                    </>
                                )}
                            </div>
                        </div>
                        <div className={`campaign-status ${isCurrentlyActive ? 'is-active' : 'is-archived'}`}>
                            {displayStatus.toUpperCase()}
                        </div>
                    </div>
                )}
            </div>
        );
    };
    const getCampaignDisplayStatus = (campaign) => {
        if (campaign.status === 'archived') {
            return 'Zarchiwizowana';
        }

        if (campaign.status === 'paused') {
            return 'Wstrzymana';
        }

        const now = Date.now();
        const start = new Date(campaign.start_date).getTime();
        const end = new Date(campaign.end_date).getTime();

        if (now < start) return 'Zaplanowana';
        if (now >= end) return 'Zakończona';

        return 'Aktywna';
    };

    return (
        <div className="dashboard">
            <aside className="dashboard-sidebar">
                <div className="sidebar-header">
                    <h2>Kampanie</h2>
                </div>

                <button
                    type="button"
                    className="btn-primary btn-full"
                    onClick={() => setShowCampaignForm((visible) => !visible)}
                >
                    {showCampaignForm ? 'Anuluj' : '+ Nowa kampania'}
                </button>

                {showCampaignForm && (
                    <form className="form-card" onSubmit={handleCreateCampaign}>
                        <div>
                            <label htmlFor="new-campaign-name">Nazwa kampanii</label>
                            <input
                                id="new-campaign-name" type="text" required
                                placeholder="Np. Kampania letnia" value={newCampaign.name}
                                onChange={(event) => setNewCampaign({ ...newCampaign, name: event.target.value })}
                            />
                        </div>
                        <div>
                            <label htmlFor="new-campaign-start">Data rozpoczęcia</label>
                            <input
                                id="new-campaign-start" type="datetime-local" required
                                value={newCampaign.start_date}
                                onChange={(event) => setNewCampaign({ ...newCampaign, start_date: event.target.value })}
                            />
                        </div>
                        <div>
                            <label htmlFor="new-campaign-end">Data zakończenia</label>
                            <input
                                id="new-campaign-end" type="datetime-local" required
                                value={newCampaign.end_date}
                                onChange={(event) => setNewCampaign({ ...newCampaign, end_date: event.target.value })}
                            />
                        </div>
                        <button type="submit" className="btn-submit">Utwórz kampanię</button>
                    </form>
                )}

                <div className="campaign-list">
                    {campaignsLoading && <p className="empty-state">Ładowanie kampanii...</p>}
                    {!campaignsLoading && campaignsError && (
                        <p className="empty-state" role="alert">{campaignsError}</p>
                    )}
                    {!campaignsLoading && !campaignsError && campaigns.length === 0 && (
                        <p className="empty-state">Nie ma jeszcze żadnych kampanii.</p>
                    )}
                    {!campaignsLoading && !campaignsError && campaigns.length > 0 && activeCampaigns.length === 0 && (
                        <p className="empty-state">Brak aktywnych kampanii.</p>
                    )}

                    {activeCampaigns.map(renderCampaign)}

                    {archivedCampaigns.length > 0 && (
                        <section className="archived-campaigns">
                            <button
                                type="button"
                                className="archived-toggle"
                                aria-expanded={showArchivedCampaigns}
                                onClick={() => setShowArchivedCampaigns((visible) => !visible)}
                            >
                                <span className="archived-toggle-label">
                                    <span className="archived-chevron" aria-hidden="true">
                                        {showArchivedCampaigns ? '▾' : '▸'}
                                    </span>
                                    Zarchiwizowane kampanie
                                </span>
                                <span className="archived-count">{archivedCampaigns.length}</span>
                            </button>
                            {showArchivedCampaigns && (
                                <div className="archived-campaign-list">
                                    {archivedCampaigns.map(renderCampaign)}
                                </div>
                            )}
                        </section>
                    )}
                </div>
            </aside>

            <main className="dashboard-main">
                {!selectedCampaign ? (
                    <div className="empty-state">
                        Wybierz kampanię z listy, aby wyświetlić jej reklamy i statystyki.
                    </div>
                ) : (
                    <>
                        <div className="main-header">
                            <div>
                                <h2>{selectedCampaign.name}</h2>
                                {selectedCampaignArchived && (
                                    <p className="campaign-status is-archived">
                                        Kampania jest zarchiwizowana i nie przyjmuje nowych reklam.
                                    </p>
                                )}
                            </div>
                            <button
                                type="button" className="btn-add-ad"
                                disabled={selectedCampaignArchived}
                                onClick={() => setShowAdForm((visible) => !visible)}
                            >
                                {showAdForm ? 'Anuluj dodawanie' : '+ Dodaj reklamę'}
                            </button>
                        </div>

                        {showAdForm && !selectedCampaignArchived && (
                            <form className="form-card" onSubmit={handleCreateAd}>
                                <div>
                                    <label htmlFor="ad-image">Plik graficzny kreacji (.png, .jpg, .webp)</label>
                                    <div
                                        className={`file-dropzone ${isDraggingFile ? 'is-dragging' : ''} ${adFormState.image ? 'has-file' : ''}`}
                                        onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true); }}
                                        onDragLeave={() => setIsDraggingFile(false)}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            setIsDraggingFile(false);
                                            const droppedFile = e.dataTransfer.files?.[0];
                                            if (droppedFile) handleFileSelect(droppedFile);
                                        }}
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        <input
                                            ref={fileInputRef}
                                            id="ad-image"
                                            type="file"
                                            className="file-input-hidden"
                                            accept="image/png,image/jpeg,image/jpg,image/webp"
                                            onChange={(event) => handleFileSelect(event.target.files?.[0] || null)}
                                        />
                                        {adFormState.previewUrl ? (
                                            <div className="dropzone-preview">
                                                <img src={adFormState.previewUrl} alt="Podgląd wybranego baneru" />
                                                <div className="dropzone-file-info">
                                                    <strong>{adFormState.image?.name}</strong>
                                                    <span>Kliknij lub przeciągnij inny plik, aby podmienić</span>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="dropzone-placeholder">
                                                <svg
                                                    className="dropzone-icon"
                                                    width="28"
                                                    height="28"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    strokeWidth="1.8"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <rect x="3" y="3" width="18" height="18" rx="2" />
                                                    <circle cx="8.5" cy="8.5" r="1.5" />
                                                    <polyline points="21 15 16 10 5 21" />
                                                </svg>
                                                <strong>Kliknij, aby wybrać plik graficzny lub przeciągnij go tutaj</strong>
                                                <span>Obsługiwane formaty: PNG, JPG, WEBP</span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="context-features-section">
                                    <label>Wstępne cechy kontekstowe kreacji</label>
                                    <div className="features-grid">
                                        <div className="feature-group">
                                            <span className="feature-group-title">
                                                Docelowa grupa wiekowa
                                            </span>

                                            <div className="choice-pills">
                                                {featureDict.age_groups.map((age) => (
                                                    <label
                                                        key={age.feature_key}
                                                        className={`choice-pill ${
                                                            adFormState.target_age.includes(age.feature_key) ? 'is-checked' : ''
                                                        }`}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            name="target_age"
                                                            value={age.feature_key}
                                                            checked={adFormState.target_age.includes(age.feature_key)}
                                                            onChange={() => toggleAdFormOption('target_age', age.feature_key)}
                                                        />
                                                        <span>{age.label}</span>
                                                    </label>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="feature-group">
                                            <span className="feature-group-title">
                                                Docelowe urządzenie
                                            </span>

                                            <div className="choice-pills">
                                                {featureDict.devices.map((dev) => (
                                                    <label
                                                        key={dev.feature_key}
                                                        className={`choice-pill ${
                                                            adFormState.device.includes(dev.feature_key) ? 'is-checked' : ''
                                                        }`}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            name="device"
                                                            value={dev.feature_key}
                                                            checked={adFormState.device.includes(dev.feature_key)}
                                                            onChange={() => toggleAdFormOption('device', dev.feature_key)}
                                                        />
                                                        <span>{dev.label}</span>
                                                    </label>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="feature-group feature-group-full">
                                            <span className="feature-group-title">Kategorie zainteresowań (segmenty odbiorców)</span>
                                            <div className="choice-pills">
                                                {featureDict.interests.map((cat) => {
                                                    const checked = adFormState.interests.includes(cat.feature_key);
                                                    return (
                                                        <label
                                                            key={cat.feature_key}
                                                            className={`choice-pill ${checked ? 'is-checked' : ''}`}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                value={cat.feature_key}
                                                                checked={checked}
                                                                onChange={() => toggleAdFormOption('interests', cat.feature_key)}
                                                            />
                                                            <span>{cat.label}</span>
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <button type="submit" className="btn-submit">Wgraj reklamę</button>
                            </form>
                        )}

                        {detailsError && <p className="empty-state" role="alert">{detailsError}</p>}

                        <div className="ads-grid">
                            {ads.length === 0 ? (
                                <p className="empty-ads">Brak reklam w tej kampanii.</p>
                            ) : ads.map((ad) => {
                                const adStats = stats[ad.id] || { impressions: 0, clicks: 0, ctr: 0 };
                                const ctr = Number(adStats.ctr) || 0;
                                const isHighestCtr = maxCtr > 0 && Math.abs(ctr - maxCtr) < 1e-9;
                                const imageBroken = brokenImages[ad.id];
                                const parsedFeatures = parseAdFeatures(ad.context_features);

                                return (
                                    <article className="ad-card" key={ad.id}>
                                        <button
                                            type="button"
                                            className="ad-preview ad-preview-button"
                                            onClick={() => handleShowAdStats(ad)}
                                            aria-label={`Otwórz szczegóły reklamy ${ad.id}`}
                                        >
                                            {ad.image_url && !imageBroken ? (
                                                <img
                                                    className="ad-image"
                                                    src={ad.image_url}
                                                    alt={`Podgląd reklamy ${ad.id}`}
                                                    loading="lazy"
                                                    onError={() => setBrokenImages((previous) => ({
                                                        ...previous, [ad.id]: true,
                                                    }))}
                                                />
                                            ) : (
                                                <span className="ad-preview-placeholder">
                                                Brak podglądu reklamy
                                            </span>
                                            )}
                                        </button>
                                        <div className="ad-details">
                                            <div className="ad-meta-row ad-card-actions-row">
                                                <div style={{ display: 'flex', gap: '6px' }}>
                                                    <button
                                                        type="button"
                                                        className="btn-secondary btn-small"
                                                        onClick={() => handleShowAdStats(ad)}
                                                    >
                                                        Szczegóły
                                                    </button>
                                                    <button
                                                        type="button" className="btn-danger btn-small"
                                                        onClick={() => handleDeleteAd(ad.id)}
                                                    >Usuń</button>
                                                </div>
                                            </div>

                                            {parsedFeatures && (
                                                <div className="ad-feature-badges">
                                                    {parsedFeatures.target_age && (
                                                        <span className="ad-badge">
                                                            Wiek: {Array.isArray(parsedFeatures.target_age)
                                                                ? parsedFeatures.target_age.join(', ')
                                                                : parsedFeatures.target_age}
                                                        </span>
                                                    )}

                                                    {parsedFeatures.device && (
                                                        <span className="ad-badge">
                                                            Urządzenie: {Array.isArray(parsedFeatures.device)
                                                                ? parsedFeatures.device
                                                                    .map((device) => dynamicDeviceLabels[device] || device)
                                                                    .join(', ')
                                                            : dynamicDeviceLabels[parsedFeatures.device] || parsedFeatures.device}
                                                        </span>
                                                    )}
                                                    {Array.isArray(parsedFeatures.interests) && parsedFeatures.interests.map((intItem) => (
                                                        <span key={intItem} className="ad-badge ad-badge-muted">
                                                            {dynamicInterestLabels[intItem] || intItem}
                                                        </span>
                                                    ))}
                                                </div>
                                            )}

                                            <div className="ad-stat-row">
                                                <span>Wyświetlenia</span>
                                                <strong>{Number(adStats.impressions) || 0}</strong>
                                            </div>
                                            <div className="ad-stat-row">
                                                <span>Kliknięcia</span>
                                                <strong>{Number(adStats.clicks) || 0}</strong>
                                            </div>
                                            <div className={`ad-ctr-row ${isHighestCtr ? 'is-highest-ctr' : ''}`}>
                                                <span>CTR</span>
                                                <span>{(ctr * 100).toFixed(2)}%</span>
                                            </div>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>

                        {selectedAdForStats && (
                            <div
                                className="click-stats-overlay"
                                onMouseDown={(event) => {
                                    if (event.target === event.currentTarget) {
                                        closeAdStats();
                                    }
                                }}
                            >
                                <section
                                    className="click-stats-modal"
                                    role="dialog"
                                    aria-modal="true"
                                    aria-labelledby="click-stats-title"
                                >
                                    <div className="click-stats-header">
                                        <div>
                                            <h3 id="click-stats-title">
                                                Szczegółowe statystyki kreacji
                                            </h3>
                                            <span className="click-stats-id">
                                                ID: {selectedAdForStats.id}
                                            </span>
                                        </div>

                                        <button
                                            type="button"
                                            className="btn-secondary btn-small"
                                            onClick={closeAdStats}
                                        >
                                            Zamknij
                                        </button>
                                    </div>

                                    {adClickStatsLoading && (
                                        <p>Ładowanie statystyk...</p>
                                    )}

                                    {adClickStatsError && (
                                        <p className="click-stats-error">
                                            {adClickStatsError}
                                        </p>
                                    )}

                                    {adClickStats && (
                                        <>
                                            <div className="click-stats-summary">
                                                <div>
                                                    <span>Łączna liczba wyświetleń</span>
                                                    <strong>{adClickStats.total_impressions}</strong>
                                                </div>

                                                <div>
                                                    <span>Łączna liczba kliknięć</span>
                                                    <strong>{adClickStats.total_clicks}</strong>
                                                </div>
                                            </div>

                                            <div className="click-stats-grid">
                                                <section className="click-stats-panel">
                                                    <h4>Grupa wiekowa</h4>
                                                    <p className="click-stats-legend">
                                                        Kliknięcia / wyświetlenia
                                                    </p>

                                                    {renderSegmentRows(
                                                        adClickStats.by_age_group,
                                                        (label) => label === 'Nieznany'
                                                            ? 'Nieznana'
                                                            : `${label} lat`
                                                    )}
                                                </section>

                                                <section className="click-stats-panel">
                                                    <h4>Urządzenie</h4>
                                                    <p className="click-stats-legend">
                                                        Kliknięcia / wyświetlenia
                                                    </p>

                                                    {renderSegmentRows(
                                                        adClickStats.by_device,
                                                        (label) => DEVICE_LABELS[label] || label
                                                    )}
                                                </section>

                                                <section className="click-stats-panel">
                                                    <h4>Zainteresowania</h4>
                                                    <p className="click-stats-legend">
                                                        Kliknięcia / wyświetlenia
                                                    </p>

                                                    {renderSegmentRows(
                                                        adClickStats.by_interest,
                                                        (label) => INTEREST_LABELS[label] || label
                                                    )}
                                                </section>
                                            </div>

                                            <section className="click-stats-history">
                                                <h4>Ostatnie kliknięcia</h4>

                                                {adClickStats.recent_clicks.length === 0 ? (
                                                    <p>Nie zarejestrowano jeszcze żadnych kliknięć.</p>
                                                ) : (
                                                    <div className="click-stats-table-wrap">
                                                        <table>
                                                            <thead>
                                                            <tr>
                                                                <th>Data</th>
                                                                <th>Wiek</th>
                                                                <th>Zainteresowania</th>
                                                                <th>Urządzenie</th>
                                                            </tr>
                                                            </thead>

                                                            <tbody>
                                                            {adClickStats.recent_clicks.map((click) => (
                                                                <tr key={click.id}>
                                                                    <td>
                                                                        {new Date(click.created_at).toLocaleString('pl-PL')}
                                                                    </td>
                                                                    <td>{click.age_group}</td>
                                                                    <td>
                                                                        {click.interests.length > 0
                                                                            ? click.interests
                                                                                .map((interest) => INTEREST_LABELS[interest] || interest)
                                                                                .join(', ')
                                                                            : 'Brak danych'}
                                                                    </td>
                                                                    <td>
                                                                        {DEVICE_LABELS[click.device] || click.device}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </section>
                                        </>
                                    )}
                                </section>
                            </div>
                        )}
                    </>
                )}
            </main>
        </div>
    );
}