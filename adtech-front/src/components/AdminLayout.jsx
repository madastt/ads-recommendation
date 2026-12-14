import { NavLink, useNavigate } from 'react-router-dom';
import './AdminLayout.css';

const NavIcon = ({ name }) => {
    const props = {
        width: 16,
        height: 16,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { flexShrink: 0 },
    };

    switch (name) {
        case 'campaigns':
            return (
                <svg {...props}>
                    <rect x="3" y="3" width="7" height="7" rx="1" />
                    <rect x="14" y="3" width="7" height="7" rx="1" />
                    <rect x="3" y="14" width="7" height="7" rx="1" />
                    <rect x="14" y="14" width="7" height="7" rx="1" />
                </svg>
            );
        case 'features':
            return (
                <svg {...props}>
                    <path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.42 0l8.58-8.58a1 1 0 0 0 0-1.42Z" />
                    <circle cx="7" cy="7" r="1.5" />
                </svg>
            );
        case 'config':
            return (
                <svg {...props}>
                    <line x1="4" y1="6" x2="20" y2="6" />
                    <circle cx="9" cy="6" r="2" />
                    <line x1="4" y1="12" x2="20" y2="12" />
                    <circle cx="15" cy="12" r="2" />
                    <line x1="4" y1="18" x2="20" y2="18" />
                    <circle cx="10" cy="18" r="2" />
                </svg>
            );
        case 'state':
            return (
                <svg {...props}>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 3v9l6 3" />
                </svg>
            );
        case 'simulator':
            return (
                <svg {...props}>
                    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                </svg>
            );
        case 'decisions':
            return (
                <svg {...props}>
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="8" y1="13" x2="16" y2="13" />
                    <line x1="8" y1="17" x2="16" y2="17" />
                </svg>
            );
        case 'stats':
            return (
                <svg {...props}>
                    <line x1="18" y1="20" x2="18" y2="10" />
                    <line x1="12" y1="20" x2="12" y2="4" />
                    <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
            );
        default:
            return null;
    }
};

const NAV_GROUPS = [
    {
        label: 'Zarządzanie',
        items: [
            { to: '/', label: 'Kampanie i kreacje', icon: 'campaigns', end: true },
            { to: '/admin/features', label: 'Słownik cech', icon: 'features' },
        ],
    },
    {
        label: 'Silnik MAB',
        items: [
            { to: '/admin/mab/config', label: 'Konfigurator MAB', icon: 'config' },
            { to: '/admin/mab/state', label: 'Stan modelu MAB', icon: 'state' },
            { to: '/admin/mab/simulator', label: 'Symulator ruchu', icon: 'simulator' },
        ],
    },
    {
        label: 'Analityka',
        items: [
            { to: '/admin/decisions', label: 'Historia decyzji', icon: 'decisions' },
            { to: '/admin/stats', label: 'Obserwowalność API', icon: 'stats' },
        ],
    },
];

export default function AdminLayout({ children }) {
    const navigate = useNavigate();

    const handleLogout = () => {
        localStorage.removeItem('jwt_token');
        navigate('/login');
    };

    return (
        <div className="admin-shell">
            <aside className="admin-nav-sidebar">
                <div>
                    <div className="admin-brand">
                        <h2 className="admin-brand-title">AdTech MAB</h2>
                        <span className="admin-brand-sub">Panel optymalizacji reklam</span>
                    </div>

                    {NAV_GROUPS.map((group) => (
                        <div className="admin-nav-group" key={group.label}>
                            <div className="admin-nav-group-label">{group.label}</div>
                            <nav className="admin-nav-list">
                                {group.items.map((item) => (
                                    <NavLink
                                        key={item.to}
                                        to={item.to}
                                        end={Boolean(item.end)}
                                        className={({ isActive }) =>
                                            `admin-nav-link ${isActive ? 'is-active' : ''}`
                                        }
                                    >
                                        <NavIcon name={item.icon} />
                                        <span>{item.label}</span>
                                    </NavLink>
                                ))}
                            </nav>
                        </div>
                    ))}
                </div>

                <div className="admin-nav-footer">
                    <button
                        type="button"
                        className="admin-footer-btn"
                        onClick={() => window.open('/store', '_blank', 'noopener,noreferrer')}
                    >
                        Otwórz sklep demo
                    </button>
                    <button
                        type="button"
                        className="admin-footer-btn is-logout"
                        onClick={handleLogout}
                    >
                        Wyloguj się
                    </button>
                </div>
            </aside>

            <div className="admin-content">{children}</div>
        </div>
    );
}
