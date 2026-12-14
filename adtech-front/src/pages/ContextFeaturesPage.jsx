import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';

const FEATURE_TABS = [
    { type: 'age_group', label: 'Grupy wiekowe', placeholder: 'np. 65+ lat' },
    { type: 'device', label: 'Urządzenia', placeholder: 'np. Smart TV' },
    { type: 'interest', label: 'Kategorie zainteresowań', placeholder: 'np. Podróże' },
];

const generateFeatureKey = (label, featureType) => {
    let text = String(label || '').trim().toLowerCase();
    if (featureType === 'age_group') {
        text = text.replace(/\s+lat(a)?$/i, '').trim();
    }
    text = text
        .replace(/ł/g, 'l')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\-+]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);

    return text;
};

export default function ContextFeaturesPage() {
    const [activeType, setActiveType] = useState('interest');
    const [features, setFeatures] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [statusMsg, setStatusMsg] = useState(null);

    const [newLabel, setNewLabel] = useState('');
    const [editingId, setEditingId] = useState(null);
    const [editingLabel, setEditingLabel] = useState('');

    const fetchFeatures = async () => {
        setLoading(true);
        try {
            const res = await apiClient.get('/admin/context-features');
            setFeatures(res.data || []);
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Nie udało się pobrać słownika cech.' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchFeatures();
    }, []);

    const activeTab = FEATURE_TABS.find((t) => t.type === activeType) || FEATURE_TABS[0];
    const filtered = features.filter((f) => f.feature_type === activeType);

    const handleAdd = async (e) => {
        e.preventDefault();
        const trimmedLabel = newLabel.trim();
        const key = generateFeatureKey(trimmedLabel, activeType);

        if (!trimmedLabel || !key) {
            setStatusMsg({ type: 'error', text: 'Wpisz poprawną nazwę cechy (co najmniej jeden znak alfanumeryczny).' });
            return;
        }

        setSaving(true);
        setStatusMsg(null);
        try {
            await apiClient.post('/admin/context-features', {
                feature_type: activeType,
                feature_key: key,
                label: trimmedLabel,
                sort_order: filtered.length + 1,
            });
            setNewLabel('');
            setStatusMsg({
                type: 'success',
                text: `Dodano cechę „${trimmedLabel}” i zsynchronizowano wymiar wektora w silniku MAB.`,
            });
            await fetchFeatures();
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Nie udało się dodać cechy.' });
        } finally {
            setSaving(false);
        }
    };

    const handleToggleActive = async (feature) => {
        setStatusMsg(null);
        try {
            await apiClient.put(`/admin/context-features/${feature.id}`, {
                is_active: !feature.is_active,
            });
            setStatusMsg({
                type: 'success',
                text: `Zmieniono status cechy „${feature.label}” i zrehydrowano silnik MAB.`,
            });
            await fetchFeatures();
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Błąd aktualizacji statusu cechy.' });
        }
    };

    const handleSaveLabel = async (id) => {
        setStatusMsg(null);
        try {
            await apiClient.put(`/admin/context-features/${id}`, {
                label: editingLabel.trim(),
            });
            setEditingId(null);
            setEditingLabel('');
            setStatusMsg({ type: 'success', text: 'Zaktualizowano nazwę cechy.' });
            await fetchFeatures();
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Błąd zapisu nazwy.' });
        }
    };

    const handleDelete = async (feature) => {
        if (!window.confirm(`Usunąć cechę „${feature.label}”?`)) return;
        setStatusMsg(null);
        try {
            await apiClient.delete(`/admin/context-features/${feature.id}`);
            setStatusMsg({
                type: 'success',
                text: 'Usunięto cechę i zsynchronizowano schemat wektora w silniku MAB.',
            });
            await fetchFeatures();
        } catch (err) {
            setStatusMsg({ type: 'error', text: err.response?.data || 'Błąd usuwania cechy.' });
        }
    };

    return (
        <div className="admin-page">
            <div className="admin-page-header">
                <div>
                    <h1>Słownik cech kontekstowych</h1>
                    <p>Definiuj dostępne grupy wiekowe, urządzenia oraz kategorie zainteresowań wykorzystywane przy dodawaniu kreacji i w wektorze cech algorytmu LinUCB.</p>
                </div>
            </div>

            <div className="admin-alert is-info">
                Każda zmiana w słowniku automatycznie aktualizuje wymiar wektora cech <code>xₜ</code> w silniku Pythona (LinUCB) oraz odtwarza stan modelu z bazy danych.
            </div>

            {statusMsg && (
                <div className={`admin-alert ${statusMsg.type === 'success' ? 'is-success' : 'is-error'}`}>
                    {statusMsg.text}
                </div>
            )}

            <div className="admin-card">
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '18px' }}>
                    {FEATURE_TABS.map((tab) => {
                        const count = features.filter((f) => f.feature_type === tab.type && f.is_active).length;
                        return (
                            <button
                                key={tab.type}
                                type="button"
                                className={`admin-btn ${activeType === tab.type ? '' : 'admin-btn-secondary'}`}
                                onClick={() => setActiveType(tab.type)}
                            >
                                {tab.label} ({count})
                            </button>
                        );
                    })}
                </div>

                <form
                    onSubmit={handleAdd}
                    style={{
                        display: 'flex',
                        gap: '10px',
                        flexWrap: 'wrap',
                        alignItems: 'flex-end',
                        padding: '14px',
                        borderRadius: '10px',
                        background: '#f8fafc',
                        border: '1px solid #e5eaf2',
                        marginBottom: '18px',
                    }}
                >
                    <div style={{ flex: '1 1 280px' }}>
                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '4px', color: '#475569' }}>
                            Nazwa nowej cechy
                        </label>
                        <input
                            type="text"
                            required
                            className="admin-input"
                            style={{ width: '100%' }}
                            placeholder={activeTab.placeholder}
                            value={newLabel}
                            onChange={(e) => setNewLabel(e.target.value)}
                        />
                    </div>
                    <button type="submit" className="admin-btn" disabled={saving}>
                        {saving ? 'Dodawanie...' : '+ Dodaj cechę'}
                    </button>
                </form>

                {loading ? (
                    <p style={{ color: '#667085' }}>Ładowanie słownika cech...</p>
                ) : (
                    <div className="admin-table-wrap">
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Nazwa cechy</th>
                                    <th>Status</th>
                                    <th>Akcje</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.length === 0 ? (
                                    <tr>
                                        <td colSpan={3} style={{ color: '#667085' }}>Brak zdefiniowanych cech w tej grupie.</td>
                                    </tr>
                                ) : (
                                    filtered.map((feat) => {
                                        const isEditing = editingId === feat.id;
                                        return (
                                            <tr key={feat.id}>
                                                <td>
                                                    {isEditing ? (
                                                        <div style={{ display: 'flex', gap: '6px' }}>
                                                            <input
                                                                type="text"
                                                                className="admin-input"
                                                                value={editingLabel}
                                                                onChange={(e) => setEditingLabel(e.target.value)}
                                                            />
                                                            <button
                                                                type="button"
                                                                className="admin-btn admin-btn-sm"
                                                                onClick={() => handleSaveLabel(feat.id)}
                                                            >
                                                                Zapisz
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="admin-btn admin-btn-secondary admin-btn-sm"
                                                                onClick={() => setEditingId(null)}
                                                            >
                                                                Anuluj
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <strong>{feat.label}</strong>
                                                    )}
                                                </td>
                                                <td>
                                                    <span className={`admin-badge ${feat.is_active ? 'is-green' : ''}`}>
                                                        {feat.is_active ? 'Aktywna' : 'Wyłączona'}
                                                    </span>
                                                </td>
                                                <td>
                                                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                        {!isEditing && (
                                                            <button
                                                                type="button"
                                                                className="admin-btn admin-btn-secondary admin-btn-sm"
                                                                onClick={() => {
                                                                    setEditingId(feat.id);
                                                                    setEditingLabel(feat.label);
                                                                }}
                                                            >
                                                                Edytuj
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-secondary admin-btn-sm"
                                                            onClick={() => handleToggleActive(feat)}
                                                        >
                                                            {feat.is_active ? 'Wyłącz' : 'Włącz'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="admin-btn admin-btn-danger admin-btn-sm"
                                                            onClick={() => handleDelete(feat)}
                                                        >
                                                            Usuń
                                                        </button>
                                                    </div>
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
