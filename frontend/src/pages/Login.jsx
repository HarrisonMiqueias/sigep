import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';
import { api } from '../api/client.js';
import { useNavigate, useSearchParams } from 'react-router-dom';

export default function Login() {
  const { login, autenticado, usuario, ehTablet } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [saude, setSaude] = useState({ carregando: true, ok: false });

  const redirecionarAposLogin = () => {
    const destino = searchParams.get('destino');
    if (destino && destino.startsWith('/') && !destino.startsWith('//')) {
      navigate(destino, { replace: true });
      return;
    }
    navigate('/admin', { replace: true });
  };

  useEffect(() => {
    if (autenticado && ehTablet) {
      navigate('/tablet', { replace: true });
      return;
    }
    if (autenticado && usuario?.permissoes?.some((p) => !p.startsWith('tablet.'))) {
      redirecionarAposLogin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autenticado, usuario, ehTablet]);

  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const { data } = await api.get('/health', { timeout: 5000 });
        if (ativo) setSaude({ carregando: false, ok: Boolean(data.ok), banco: data.banco });
      } catch {
        if (ativo) setSaude({ carregando: false, ok: false });
      }
    })();
    return () => { ativo = false; };
  }, []);

  const submeter = async (e) => {
    e.preventDefault();
    setErro('');
    if (!email.trim() || !senha) {
      setErro('Informe e-mail e senha.');
      return;
    }
    setEnviando(true);
    try {
      const u = await login({ email: email.trim(), senha });
      const parlamentar = Boolean(
        u?.vereador && !u.superadmin && !(u.permissoes || []).some((p) => !p.startsWith('tablet.')),
      );
      if (parlamentar) navigate('/tablet', { replace: true });
      else redirecionarAposLogin();
    } catch (err) {
      setErro(err.message || 'Falha no login.');
    } finally {
      setEnviando(false);
    }
  };

  const statusSaude = saude.carregando
    ? 'Verificando disponibilidade...'
    : saude.ok
      ? 'Sistema disponível'
      : 'Sistema indisponível no momento';

  return (
    <div className="login-fundo">
      <aside className="login-lateral">
        <div className="login-conteudo">
          <div className="login-marca" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4, width: '100%' }}>
            <img src="/logo.png" alt="W2E" style={{ width: '100%', maxWidth: 280, height: 'auto', objectFit: 'contain', display: 'block' }} />
            <div className="login-marca-sub" style={{ fontSize: '.92rem', marginTop: 0, letterSpacing: '.06em', textTransform: 'uppercase', color: '#eaf3ff', fontWeight: 600, lineHeight: 1.3, whiteSpace: 'nowrap' }}>Gestão Eletrônica do Plenário</div>
          </div>

          <h1 className="login-titulo">O plenário da sua Câmara,<br />mais ágil e transparente.</h1>
          <p className="login-descricao">
            O W2E transforma a rotina legislativa em uma experiência moderna: mais organização nas sessões,
            mais segurança nas decisões e mais transparência para a população.
          </p>

          <div className="login-recursos">
            {[
              { icone: 'bi-calendar2-check', texto: 'Sessões organizadas do início ao fim, com pauta e ordem do dia sempre sob controle' },
              { icone: 'bi-person-check', texto: 'Presença e quórum em tempo real para decisões com mais segurança' },
              { icone: 'bi-check2-square', texto: 'Votações rápidas e confiáveis: nominal, simbólica, secreta ou em bloco' },
              { icone: 'bi-mic', texto: 'Discursos e apartes com cronômetro oficial, sem improvisos' },
              { icone: 'bi-tv', texto: 'Telão do plenário e portal público para aproximar a Câmara do cidadão' },
              { icone: 'bi-file-earmark-bar-graph', texto: 'Atas, relatórios e registros completos para uma gestão transparente' },
            ].map((item) => (
              <div key={item.icone} className="login-recurso">
                <i className={`bi ${item.icone}`} />
                <span>{item.texto}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="login-lateral-rodape">
          <div className="login-status">
            <span className={`login-status-ponto ${saude.carregando ? 'carregando' : saude.ok ? 'ok' : 'falha'}`} />
            <span>{statusSaude}</span>
          </div>
          <div className="login-aviso">
            Ambiente exclusivo para usuários autorizados. Cada acesso é registrado para garantir segurança e transparência.
          </div>
        </div>
      </aside>

      <main className="login-painel">
        <div className="login-caixa">
          <div className="login-cabecalho">
            <div className="login-sobrescrito">ACESSO AO SISTEMA</div>
            <h2 className="login-titulo-form">Entrar no sistema</h2>
            <p className="login-subtitulo">
              Use as credenciais fornecidas pela administração do sistema.
            </p>
          </div>

          {erro ? (
            <div role="alert" className="login-erro">
              <i className="bi bi-exclamation-triangle-fill" />
              <span>{erro}</span>
            </div>
          ) : null}

          <form onSubmit={submeter} noValidate>
            <label htmlFor="login-email" className="login-rotulo">E-mail</label>
            <input
              id="login-email"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              className="form-control form-control-lg login-campo"
              placeholder="nome@camara.gov.br"
              autoComplete="username"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={enviando}
            />

            <div className="login-rotulo-linha">
              <label htmlFor="login-senha" className="login-rotulo">Senha</label>
              <button
                type="button"
                className="login-mostrar-senha"
                onClick={() => setMostrarSenha((v) => !v)}
                aria-label={mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {mostrarSenha ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
            <input
              id="login-senha"
              type={mostrarSenha ? 'text' : 'password'}
              className="form-control form-control-lg login-campo login-campo-senha"
              placeholder="Sua senha"
              autoComplete="current-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              disabled={enviando}
            />

            <button type="submit" className="login-botao" disabled={enviando}>
              {enviando ? (
                <>
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                  Entrando...
                </>
              ) : (
                <>
                  <i className="bi bi-box-arrow-in-right" />
                  Entrar
                </>
              )}
            </button>
          </form>

          <div className="login-rodape">
            W2E — Gestão Eletrônica do Plenário
            <br />
            Acesso seguro e restrito aos usuários autorizados
          </div>
        </div>
      </main>
    </div>
  );
}
