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

  return (
    <div style={{ minHeight: '100vh', display: 'flex', background: '#f4f7fb', color: '#172338' }}>
      <div
        style={{
          width: 430,
          maxWidth: '100%',
          background: 'linear-gradient(160deg,#0b2545 0%,#09203c 55%,#06172e 100%)',
          color: '#fff',
          padding: '44px 38px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100vh',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 46, height: 46, borderRadius: 12, background: 'rgba(255,255,255,.1)',
                display: 'grid', placeItems: 'center', fontSize: 24,
              }}
            >
              <i className="bi bi-cpu" style={{ fontSize: 24, color: '#f3c94b' }} />
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 20, letterSpacing: 1 }}>SIGEP</div>
              <div style={{ fontSize: 12, color: '#9fb3cd', letterSpacing: 0.6 }}>PLENÁRIO ELETRÔNICO</div>
            </div>
          </div>

          <h1 style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.15, margin: '46px 0 14px' }}>
            Gestão eletrônica<br />do plenário.
          </h1>
          <p style={{ color: '#b9c7da', fontSize: 14.5, lineHeight: 1.55, maxWidth: 320 }}>
            Votação nominal, simbólica, secreta e em bloco com apuração auditável, discursos com cronômetro
            oficial, presença dos parlamentares e telão integrado — tudo sobre PostgreSQL.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 34 }}>
            {[
              { icone: 'bi-shield-lock', texto: 'Sessões com JWT (15 min), refresh rotativo e CSRF' },
              { icone: 'bi-clock-history', texto: 'Trilha de auditoria encadeada por hash SHA-256' },
              { icone: 'bi-wifi', texto: 'Tempo real via Socket.IO com reconexão automática' },
              { icone: 'bi-database-check', texto: 'Backups e recuperação com dados reais' },
            ].map((item) => (
              <div key={item.icone} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13.5, color: '#cbd7e6' }}>
                <i className={`bi ${item.icone}`} style={{ color: '#f3c94b', fontSize: 17 }} />
                <span>{item.texto}</span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ fontSize: 12, color: '#8aa0ba', marginTop: 36 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 9, height: 9, borderRadius: '50%',
                background: saude.carregando ? '#9aa8b8' : saude.ok ? '#35c77a' : '#ef6a5e',
                display: 'inline-block',
              }}
            />
            {saude.carregando
              ? 'Verificando servidor...'
              : saude.ok
                ? 'Servidor e banco de dados operacionais'
                : 'Servidor indisponível no momento'}
          </div>
          <div style={{ marginTop: 8, lineHeight: 1.5 }}>
            Acesso administrativo restrito. Todos os acessos são registrados em auditoria.
          </div>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '30px 24px' }}>
        <div style={{ width: '100%', maxWidth: 400 }}>
          <div style={{ marginBottom: 26 }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, color: '#0b6b4f' }}>ACESSO RESTRITO</div>
            <h2 style={{ fontSize: 26, fontWeight: 800, margin: '8px 0 6px' }}>Entrar no painel administrativo</h2>
            <p style={{ color: '#66778c', fontSize: 14, margin: 0 }}>
              Use as credenciais fornecidas pelo administrador do sistema.
            </p>
          </div>

          {erro ? (
            <div
              role="alert"
              style={{
                background: '#fdecea', border: '1px solid #f5c2bd', color: '#8a1c13',
                borderRadius: 10, padding: '11px 13px', fontSize: 13.5, marginBottom: 16,
                display: 'flex', gap: 9, alignItems: 'flex-start',
              }}
            >
              <i className="bi bi-exclamation-triangle-fill" style={{ marginTop: 1 }} />
              <span>{erro}</span>
            </div>
          ) : null}

          <form onSubmit={submeter} noValidate>
            <label htmlFor="login-email" style={{ fontWeight: 600, fontSize: 13.5, display: 'block', marginBottom: 6 }}>
              E-mail
            </label>
            <input
              id="login-email"
              type="email"
              className="form-control form-control-lg"
              style={{ fontSize: 15, marginBottom: 16 }}
              placeholder="nome@camara.gov.br"
              autoComplete="username"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={enviando}
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label htmlFor="login-senha" style={{ fontWeight: 600, fontSize: 13.5, margin: 0 }}>Senha</label>
              <button
                type="button"
                onClick={() => setMostrarSenha((v) => !v)}
                style={{ background: 'none', border: 0, color: '#2b5f9e', fontSize: 13, padding: 0, cursor: 'pointer' }}
              >
                {mostrarSenha ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
            <input
              id="login-senha"
              type={mostrarSenha ? 'text' : 'password'}
              className="form-control form-control-lg"
              style={{ fontSize: 15, marginBottom: 22 }}
              placeholder="Sua senha"
              autoComplete="current-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              disabled={enviando}
            />

            <button
              type="submit"
              disabled={enviando}
              style={{
                width: '100%', padding: '12px 16px', borderRadius: 10, border: 0,
                background: enviando ? '#5a7ca6' : '#0b2545', color: '#fff',
                fontWeight: 700, fontSize: 15, cursor: enviando ? 'wait' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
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

          <div
            style={{
              marginTop: 22, padding: 14, borderRadius: 10, background: '#fff',
              border: '1px solid #dde5ef', display: 'flex', gap: 12, alignItems: 'flex-start',
            }}
          >
            <i className="bi bi-tablet-landscape" style={{ fontSize: 22, color: '#0b2545', marginTop: 2 }} />
            <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
              <strong>Acesso parlamentar</strong>
              <div style={{ color: '#66778c' }}>
                Vereadores entram com e-mail e senha parlamentar, sem vínculo de aparelho.{' '}
                <a href="/tablet" style={{ fontWeight: 600 }}>Abrir acesso parlamentar</a>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 28, fontSize: 12, color: '#8a98aa', textAlign: 'center' }}>
            SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário
            <br />
            'Ambiente seguro · Conexão protegida por HTTPS em produção'
          </div>
        </div>
      </div>
    </div>
  );
}
