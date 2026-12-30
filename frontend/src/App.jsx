import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { desbloquearAudio } from './utils/som.js';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import { SocketProvider } from './contexts/SocketContext.jsx';
import Layout from './components/Layout.jsx';
import { Carregando } from './components/Comuns.jsx';
import Login from './pages/Login.jsx';
import Tablet from './pages/tablet/Tablet.jsx';
import Telao from './pages/telao/Telao.jsx';
import Portal from './pages/portal/Portal.jsx';
import PortalSessao from './pages/portal/PortalSessao.jsx';
import Dashboard from './pages/admin/Dashboard.jsx';
import Sessoes from './pages/admin/Sessoes.jsx';
import OperacaoSessao from './pages/admin/OperacaoSessao.jsx';
import Vereadores from './pages/admin/Vereadores.jsx';
import Estrutura from './pages/admin/Estrutura.jsx';
import Materias from './pages/admin/Materias.jsx';
import MateriaDetalhe from './pages/admin/MateriaDetalhe.jsx';
import Votacoes from './pages/admin/Votacoes.jsx';
import Discursos from './pages/admin/Discursos.jsx';
import Usuarios from './pages/admin/Usuarios.jsx';
import Perfis from './pages/admin/Perfis.jsx';
import Auditoria from './pages/admin/Auditoria.jsx';
import Relatorios from './pages/admin/Relatorios.jsx';
import Configuracoes from './pages/admin/Configuracoes.jsx';
import Notificacoes from './pages/admin/Notificacoes.jsx';
import Manual from './pages/admin/Manual.jsx';

function RotaAdmin() {
  const { autenticado, carregando, ehAdmin } = useAuth();
  const location = useLocation();
  if (carregando) return <Carregando texto="Verificando permissões..." />;
  if (!autenticado) {
    const destino = `${location.pathname}${location.search || ''}`;
    return <Navigate to={`/login?destino=${encodeURIComponent(destino)}`} replace />;
  }
  // Usuários exclusivamente de tablet são conduzidos à tela do tablet
  if (!ehAdmin) return <Navigate to="/tablet" replace />;
  return <Layout />;
}

function RotaTelao() {
  const { autenticado, carregando, usuario, temPermissao } = useAuth();
  const location = useLocation();
  if (carregando) return <Carregando texto="Verificando permissões..." />;
  if (!autenticado) {
    const destino = `${location.pathname}${location.search || ''}`;
    return <Navigate to={`/login?destino=${encodeURIComponent(destino)}`} replace />;
  }
  const nomeRole = String(usuario?.role?.nome || '').toLowerCase();
  const permitido = Boolean(usuario?.role?.superadmin)
    || nomeRole.includes('operador')
    || nomeRole.includes('administrador')
    || temPermissao('painel.ver', 'sessoes.operar');
  if (!permitido) return <Navigate to="/admin" replace />;
  return <Telao />;
}

export default function App() {
  useEffect(() => {
    const liberar = () => { desbloquearAudio(); };
    window.addEventListener('pointerdown', liberar);
    window.addEventListener('keydown', liberar);
    return () => {
      window.removeEventListener('pointerdown', liberar);
      window.removeEventListener('keydown', liberar);
    };
  }, []);

  return (
    <AuthProvider>
      <SocketProvider>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<Login />} />
          <Route path="/tablet" element={<Tablet />} />
          <Route path="/painel-plenario" element={<RotaTelao />} />
          <Route path="/painel-plenario/:sessaoId" element={<RotaTelao />} />
          <Route path="/portal" element={<Portal />} />
          <Route path="/portal/sessoes/:id" element={<PortalSessao />} />
          <Route path="/admin" element={<RotaAdmin />}>
            <Route index element={<Dashboard />} />
            <Route path="sessoes" element={<Sessoes />} />
            <Route path="sessoes/:id" element={<OperacaoSessao />} />
            <Route path="votacoes" element={<Votacoes />} />
            <Route path="discursos" element={<Discursos />} />
            <Route path="vereadores" element={<Vereadores />} />
            <Route path="estrutura" element={<Estrutura />} />
            <Route path="materias" element={<Materias />} />
            <Route path="materias/:id" element={<MateriaDetalhe />} />
            <Route path="usuarios" element={<Usuarios />} />
            <Route path="perfis" element={<Perfis />} />
            <Route path="relatorios" element={<Relatorios />} />
            <Route path="auditoria" element={<Auditoria />} />
            <Route path="configuracoes" element={<Configuracoes />} />
            <Route path="notificacoes" element={<Notificacoes />} />
            <Route path="manual" element={<Manual />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </SocketProvider>
    </AuthProvider>
  );
}
