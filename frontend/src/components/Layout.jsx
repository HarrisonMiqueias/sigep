import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, mensagemErro } from '../api/client.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useSocketStatus } from '../contexts/SocketContext.jsx';
import { formatarDataHora, rotulo } from '../utils/format.js';
import { Campo, Feedback, ModalBase } from './Ui.jsx';
import { Carregando } from './Comuns.jsx';

const MENU = [
  { grupo: 'Operação', itens: [
    { para: '/admin', fim: true, icone: 'bi-speedometer2', texto: 'Dashboard', perms: ['dashboard.ver'], sempre: true },
    { para: '/admin/sessoes', icone: 'bi-calendar2-week', texto: 'Sessões', perms: ['sessoes.ver'] },
    { para: '/admin/votacoes', icone: 'bi-check2-square', texto: 'Votações', perms: ['votacoes.ver'] },
    { para: '/admin/discursos', icone: 'bi-mic', texto: 'Discursos', perms: ['discursos.ver'] },
  ] },
  { grupo: 'Cadastros', itens: [
    { para: '/admin/vereadores', icone: 'bi-people', texto: 'Vereadores', perms: ['vereadores.ver'] },
    { para: '/admin/estrutura', icone: 'bi-diagram-3', texto: 'Estrutura', perms: ['partidos.ver', 'legislaturas.ver', 'mesa.ver', 'comissoes.ver'] },
    { para: '/admin/materias', icone: 'bi-journal-text', texto: 'Matérias', perms: ['materias.ver'] },
    { para: '/admin/dispositivos', icone: 'bi-tablet-landscape', texto: 'Dispositivos', perms: ['dispositivos.ver', 'dispositivos.gerenciar'] },
    { para: '/admin/usuarios', icone: 'bi-person-badge', texto: 'Usuários', perms: ['usuarios.ver'] },
    { para: '/admin/perfis', icone: 'bi-shield-lock', texto: 'Perfis e permissões', perms: ['perfis.ver'] },
  ] },
  { grupo: 'Gestão e controle', itens: [
    { para: '/admin/relatorios', icone: 'bi-file-earmark-bar-graph', texto: 'Relatórios', perms: ['relatorios.ver'] },
    { para: '/admin/auditoria', icone: 'bi-fingerprint', texto: 'Auditoria', perms: ['auditoria.ver'] },
    { para: '/admin/configuracoes', icone: 'bi-gear', texto: 'Configurações', perms: ['configuracoes.ver', 'configuracoes.editar'] },
    { para: '/admin/notificacoes', icone: 'bi-bell', texto: 'Notificações', perms: [] },
  ] },
  { grupo: 'Ajuda', itens: [
    { para: '/admin/manual', icone: 'bi-book', texto: 'Manual do usuário', perms: [] },
  ] },
];

const TITULOS = [
  [/^\/admin\/sessoes\/[^/]+$/, 'Operação da sessão'],
  [/^\/admin\/sessoes$/, 'Sessões'],
  [/^\/admin\/materias\/[^/]+$/, 'Detalhes da matéria'],
  [/^\/admin\/materias$/, 'Matérias legislativas'],
  [/^\/admin\/votacoes$/, 'Votações'],
  [/^\/admin\/discursos$/, 'Discursos e apartes'],
  [/^\/admin\/vereadores$/, 'Vereadores'],
  [/^\/admin\/estrutura$/, 'Estrutura legislativa'],
  [/^\/admin\/dispositivos$/, 'Dispositivos e tablets'],
  [/^\/admin\/usuarios$/, 'Usuários'],
  [/^\/admin\/perfis$/, 'Perfis e permissões'],
  [/^\/admin\/relatorios$/, 'Relatórios'],
  [/^\/admin\/auditoria$/, 'Auditoria'],
  [/^\/admin\/configuracoes$/, 'Configurações'],
  [/^\/admin\/notificacoes$/, 'Notificações'],
  [/^\/admin\/manual$/, 'Manual do usuário'],
  [/^\/admin$/, 'Dashboard'],
];

export default function Layout() {
  const { usuario, contexto, sair, temPermissao, ehAdmin, autenticado, carregando, atualizarUsuario } = useAuth();
  const { conectado, notificacao, versaoNotificacoes, limparNotificacao } = useSocketStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuAberto, setMenuAberto] = useState(false);
  const [notifs, setNotifs] = useState({ itens: [], naoLidas: 0 });
  const [painelNotif, setPainelNotif] = useState(false);
  const [modalSenha, setModalSenha] = useState(false);
  const [senha, setSenha] = useState({ atual: '', nova: '', confirmar: '' });
  const [erroSenha, setErroSenha] = useState('');
  const [okSenha, setOkSenha] = useState('');
  const [salvandoSenha, setSalvandoSenha] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => { setMenuAberto(false); }, [location.pathname]);

  const titulo = useMemo(() => {
    const achou = TITULOS.find(([re]) => re.test(location.pathname));
    return achou ? achou[1] : 'Administração';
  }, [location.pathname]);

  const carregarNotificacoes = useCallback(async () => {
    try {
      const { data } = await api.get('/notificacoes');
      setNotifs(data);
    } catch { /* silencioso */ }
  }, []);

  useEffect(() => {
    if (!autenticado) return undefined;
    carregarNotificacoes();
    const timer = setInterval(carregarNotificacoes, 45000);
    return () => clearInterval(timer);
  }, [autenticado, carregarNotificacoes, versaoNotificacoes]);

  useEffect(() => {
    if (notificacao) carregarNotificacoes();
  }, [notificacao, carregarNotificacoes]);

  const marcarLida = async (id) => {
    try {
      await api.post(`/notificacoes/${id}/lida`, {});
      carregarNotificacoes();
    } catch (e) { setErro(mensagemErro(e)); }
  };
  const marcarTodas = async () => {
    try {
      await api.post('/notificacoes/marcar-todas-lidas', {});
      carregarNotificacoes();
    } catch (e) { setErro(mensagemErro(e)); }
  };

  const sairAgora = async () => {
    try { await sair(); } finally { navigate('/login', { replace: true }); }
  };

  const abrirSenha = () => {
    setSenha({ atual: '', nova: '', confirmar: '' });
    setErroSenha('');
    setOkSenha('');
    setModalSenha(true);
  };

  const alterarSenha = async (e) => {
    e.preventDefault();
    setErroSenha('');
    setOkSenha('');
    if (!senha.atual || !senha.nova) { setErroSenha('Preencha a senha atual e a nova senha.'); return; }
    if (senha.nova !== senha.confirmar) { setErroSenha('A confirmação não coincide com a nova senha.'); return; }
    setSalvandoSenha(true);
    try {
      await api.post('/auth/alterar-senha', { senhaAtual: senha.atual, novaSenha: senha.nova });
      setOkSenha('Senha alterada com sucesso. As demais sessões abertas foram encerradas.');
      setSenha({ atual: '', nova: '', confirmar: '' });
      await atualizarUsuario();
    } catch (err) {
      setErroSenha(mensagemErro(err, 'Não foi possível alterar a senha.'));
    } finally {
      setSalvandoSenha(false);
    }
  };

  if (carregando) return <Carregando texto="Verificando sessão..." />;
  if (!autenticado) {
    return (
      <div className="p-5 text-center">
        <i className="bi bi-lock" style={{ fontSize: 40 }} />
        <h2 className="h5 mt-3">Acesso restrito</h2>
        <p className="texto-suave">Entre com um usuário autorizado para acessar a administração.</p>
        <Link to="/login" className="btn btn-sigep">Ir para o login</Link>
      </div>
    );
  }
  if (!ehAdmin) {
    return (
      <div className="p-5 text-center">
        <i className="bi bi-tablet-landscape" style={{ fontSize: 40 }} />
        <h2 className="h5 mt-3">Este acesso é destinado ao tablet parlamentar</h2>
        <p className="texto-suave">Seu usuário não possui permissões administrativas.</p>
        <div className="d-flex gap-2 justify-content-center">
          <Link to="/tablet" className="btn btn-sigep">Abrir modo tablet</Link>
          <button type="button" className="btn btn-outline-secondary" onClick={sairAgora}>Sair</button>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${menuAberto ? 'aberta' : ''}`}>
        <div className="admin-marca">
          <div className="escudo">S</div>
          <div>
            <strong>SIGEP</strong>
            <small>{contexto?.instituicao?.sigla || 'Plenário eletrônico'}</small>
          </div>
        </div>
        <nav className="admin-menu" aria-label="Menu administrativo">
          {MENU.map((g) => {
            const itens = g.itens.filter((i) => !i.perms.length || temPermissao(i.perms));
            if (!itens.length) return null;
            return (
              <div key={g.grupo}>
                <div className="grupo">{g.grupo}</div>
                {itens.map((i) => (
                  <NavLink key={i.para} to={i.para} end={Boolean(i.fim)} className={({ isActive }) => (isActive ? 'ativo' : '')}>
                    <i className={`bi ${i.icone}`} />
                    <span>{i.texto}</span>
                  </NavLink>
                ))}
              </div>
            );
          })}
          <div className="grupo">Telas</div>
          <a href="/portal" target="_blank" rel="noreferrer"><i className="bi bi-globe2" /><span>Portal público</span></a>
          <a href="/tablet" target="_blank" rel="noreferrer"><i className="bi bi-tablet" /><span>Modo tablet</span></a>
        </nav>
        <div className="p-3 small" style={{ borderTop: '1px solid rgba(255,255,255,.08)', color: '#8fa3bf' }}>
          <div className="fw-semibold text-white text-truncate">{usuario?.nome}</div>
          <div className="text-truncate">{usuario?.email}</div>
          <div className="mt-1" style={{ fontSize: '.72rem' }}>{(usuario?.perfis || []).join(', ')}</div>
        </div>
      </aside>
      {menuAberto ? <div className="admin-overlay" onClick={() => setMenuAberto(false)} role="presentation" /> : null}

      <div className="admin-conteudo">
        <header className="admin-topbar">
          <div className="titulo-area">
            <button type="button" className="btn btn-sm btn-outline-secondary d-lg-none" onClick={() => setMenuAberto((v) => !v)} aria-label="Abrir menu">
              <i className="bi bi-list" />
            </button>
            <span className="text-truncate">{titulo}</span>
          </div>
          <div className="admin-topbar-acoes">
            <span className={`etiqueta ${conectado ? 'etiqueta-sucesso' : 'etiqueta-perigo'} d-none d-md-inline-flex`} title="Conexão em tempo real">
              <i className={`bi ${conectado ? 'bi-wifi' : 'bi-wifi-off'}`} /> {conectado ? 'Tempo real' : 'Sem tempo real'}
            </span>
            <div className="position-relative">
              <button type="button" className="btn btn-sm btn-outline-secondary notif-sino" onClick={() => { setPainelNotif((v) => !v); carregarNotificacoes(); }} aria-label="Notificações">
                <i className="bi bi-bell" />
                {notifs.naoLidas > 0 ? <span className="badge rounded-pill bg-danger">{notifs.naoLidas}</span> : null}
              </button>
              {painelNotif ? (
                <div className="sigep-card position-absolute end-0 mt-2 p-0" style={{ width: 340, zIndex: 1050, maxHeight: 430, overflowY: 'auto' }}>
                  <div className="sigep-card-header p-3">
                    <strong>Notificações</strong>
                    {notifs.naoLidas > 0 ? (
                      <button type="button" className="btn btn-link btn-sm p-0" onClick={marcarTodas}>Marcar todas como lidas</button>
                    ) : null}
                  </div>
                  <div>
                    {notifs.itens.length === 0 ? <div className="p-3 small texto-suave">Nenhuma notificação.</div> : null}
                    {notifs.itens.map((n) => (
                      <div key={n.id} className="p-3 border-bottom" style={{ background: n.lida_em ? '#fff' : '#f1f6fd' }}>
                        <div className="d-flex justify-content-between gap-2">
                          <strong className="small">{n.titulo}</strong>
                          <span className="etiqueta etiqueta-neutra">{rotulo('notificacaoTipo', n.tipo)}</span>
                        </div>
                        {n.mensagem ? <div className="small texto-suave mt-1">{n.mensagem}</div> : null}
                        <div className="d-flex justify-content-between align-items-center mt-2">
                          <span className="texto-suave" style={{ fontSize: '.72rem' }}>{formatarDataHora(n.criado_em)}</span>
                          {!n.lida_em ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => marcarLida(n.id)}>Marcar lida</button> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="p-2 text-center border-top">
                    <Link to="/admin/notificacoes" className="small" onClick={() => setPainelNotif(false)}>Ver todas</Link>
                  </div>
                </div>
              ) : null}
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary d-none d-sm-inline-flex" onClick={abrirSenha} title="Alterar minha senha">
              <i className="bi bi-key" />
            </button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={sairAgora} title="Sair">
              <i className="bi bi-box-arrow-right" /> <span className="d-none d-sm-inline">Sair</span>
            </button>
          </div>
        </header>
        <main className="admin-principal">
          <Feedback erro={erro} aoFecharErro={() => setErro('')} />
          <Outlet />
        </main>
      </div>

      <ModalBase
        aberto={modalSenha}
        titulo="Alterar minha senha"
        aoFechar={() => setModalSenha(false)}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalSenha(false)}>Fechar</button>
            <button type="submit" form="form-senha" className="btn btn-sigep" disabled={salvandoSenha}>{salvandoSenha ? 'Salvando...' : 'Alterar senha'}</button>
          </>
        )}
      >
        <form id="form-senha" onSubmit={alterarSenha}>
          <Feedback erro={erroSenha} sucesso={okSenha} aoFecharErro={() => setErroSenha('')} />
          <Campo rotulo="Senha atual" obrigatorio>
            <input type="password" className="form-control" autoComplete="current-password" value={senha.atual} onChange={(e) => setSenha((s) => ({ ...s, atual: e.target.value }))} />
          </Campo>
          <Campo rotulo="Nova senha" obrigatorio dica="Mínimo de 8 caracteres, com letras maiúsculas, minúsculas, número e símbolo; evite dados pessoais.">
            <input type="password" className="form-control" autoComplete="new-password" value={senha.nova} onChange={(e) => setSenha((s) => ({ ...s, nova: e.target.value }))} />
          </Campo>
          <Campo rotulo="Confirmar nova senha" obrigatorio>
            <input type="password" className="form-control" autoComplete="new-password" value={senha.confirmar} onChange={(e) => setSenha((s) => ({ ...s, confirmar: e.target.value }))} />
          </Campo>
        </form>
      </ModalBase>
    </div>
  );
}
