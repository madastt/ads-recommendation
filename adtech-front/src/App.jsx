import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import AdminLayout from './components/AdminLayout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Store from './pages/Store';
import ApiDashboard from './pages/ApiDashboard';
import MabConfigPage from './pages/MabConfigPage';
import MabStatePage from './pages/MabStatePage';
import MabSimulatorPage from './pages/MabSimulatorPage';
import DecisionHistoryPage from './pages/DecisionHistoryPage';
import ContextFeaturesPage from './pages/ContextFeaturesPage';

const ProtectedAdmin = ({ children }) => {
    const token = localStorage.getItem('jwt_token');
    if (!token) {
        return <Navigate to="/login" replace />;
    }
    return <AdminLayout>{children}</AdminLayout>;
};

export default function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/store" element={<Store />} />

                <Route
                    path="/"
                    element={
                        <ProtectedAdmin>
                            <Dashboard />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/mab/config"
                    element={
                        <ProtectedAdmin>
                            <MabConfigPage />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/mab/state"
                    element={
                        <ProtectedAdmin>
                            <MabStatePage />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/mab/simulator"
                    element={
                        <ProtectedAdmin>
                            <MabSimulatorPage />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/decisions"
                    element={
                        <ProtectedAdmin>
                            <DecisionHistoryPage />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/features"
                    element={
                        <ProtectedAdmin>
                            <ContextFeaturesPage />
                        </ProtectedAdmin>
                    }
                />
                <Route
                    path="/admin/stats"
                    element={
                        <ProtectedAdmin>
                            <ApiDashboard />
                        </ProtectedAdmin>
                    }
                />
            </Routes>
        </BrowserRouter>
    );
}
