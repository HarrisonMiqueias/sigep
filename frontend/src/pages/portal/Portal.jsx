import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { formatarData, formatarDataHora, formatarHoraCurta, rotulo } from '../../utils/format.js';
import { Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';

export function CabecalhoPortal({ instituicao, titulo, subtitulo, children }) {
  const inst = instituicao || {};
  const cor = inst.corPrimaria || '#0b2545';
  return (
    <header className="portal-topo" style={{ background: `linear-gradient(120deg, ${cor}, #14406f)` }}>
      <div className="portal-topo-conteudo">
        <div className="portal-marca">
          {inst.brasaoUrl || inst.logoUrl ? (
            <img src={inst.brasaoUrl || inst.logoUrl} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          ) : null}
          <div>
            <h1>{inst.nome || 'Câmara Municipal'}</h1>
            <small>
              {[inst.sigla, inst.municipio && inst.uf ? `${inst.municipio} - ${inst.uf}` : inst.municipio || inst.uf].filter(Boolean).join(' · ') || 'Portal da transparência legislativa'}
            </small>
            {subtitulo ? <div className="small" style={{ color: 'rgba(255,255,255,.75)' }}>{subtitulo}</div> : null}
          </div>
        </div>
        {children || (
          <nav className="portal-nav" aria-label="Navegação do portal">
            <a href="/portal">Início</a>
            {inst.modoDemonstracao ? <span className="etiqueta etiqueta-alerta align-self-center">Ambiente de demonstração</span> : null}
            <Link to="/login">Acesso restrito</Link>
          </nav>
        )}
      </div>
    </header>
  );
}

function CartaoSessao({ s, aoVivo = false }) {
  return (
    <article className="portal-sessao-card" style={aoVivo ? { borderColor: '#1c7c54', boxShadow: '0 0 0 2px rgba(28,124,84,.15)' } : undefined}>
      <div className="d-flex justify-content-between align-items-start gap-2">
        <div>
          <div className="small texto-suave text-uppercase fw-bold" style={{ letterSpacing: '.04em' }}>{s.tipoNome} · {s.numero}/{s.ano}</div>
          <h3 className="mt-1">{s.titulo}</h3>
        </div>
        <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
      </div>
      <div className="small texto-suave">
        <i className="bi bi-calendar-event me-1" />{formatarData(s.data)}{s.horarioPrevisto ? ` às ${formatarHoraCurta(s.horarioPrevisto)}` : ''}
        {s.local ? <><br /><i className="bi bi-geo-alt me-1" />{s.local}</> : null}
      </div>
      <div className="small">
        {s.pautaPublicada
          ? <span className="etiqueta etiqueta-sucesso"><i className="bi bi-list-ol me-1" />Pauta publicada ({s.totalItensPauta} item(ns))</span>
          : <span className="etiqueta etiqueta-neutra">Pauta não publicada</span>}
      </div>
      <div className="d-flex gap-2 mt-auto pt-2 flex-wrap">
        <Link to={`/portal/sessoes/${s.id}`} className="btn btn-sm btn-sigep">Acompanhar sessão</Link>
        {['em_andamento', 'suspensa'].includes(s.situacao) ? (
          <a href={`/painel-plenario/${s.id}`} className="btn btn-sm btn-outline-sigep" target="_blank" rel="noreferrer">
            <i className="bi bi-tv me-1" /> Telão
          </a>
        ) : null}
      </div>
    </article>
  );
}

export default function Portal() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    try {
      const { data } = await api.get('/publico/portal');
      setDados(data);
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar o portal.'));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 30000);
    return () => clearInterval(t);
  }, [carregar]);

  if (carregando && !dados) {
    return <div className="portal-shell"><div className="p-5"><Carregando texto="Carregando portal..." /></div></div>;
  }

  const inst = dados?.instituicao || {};
  const aoVivo = dados?.sessaoAoVivoId
    ? (dados.sessoes || []).find((s) => s.id === dados.sessaoAoVivoId)
    : null;
  const proximas = (dados?.proximas || []).filter((s) => s.id !== aoVivo?.id);
  const realizadas = (dados?.realizadas || []).slice(0, 6);
  const outras = (dados?.sessoes || []).filter((s) => s.id !== aoVivo?.id && !proximas.some((p) => p.id === s.id) && !realizadas.some((r) => r.id === s.id));

  return (
    <div className="portal-shell">
      <CabecalhoPortal instituicao={inst} />

      <main className="portal-conteudo">
        {erro ? <div className="alert alert-warning py-2 small">{erro}</div> : null}

        {aoVivo ? (
          <section className="portal-ao-vivo">
            <div>
              <div className="small text-uppercase fw-bold" style={{ letterSpacing: '.08em', opacity: 0.85 }}>
                <span className="d-inline-block rounded-circle me-2" style={{ width: 9, height: 9, background: '#ff6b5e', animation: 'pulsar 1.4s infinite' }} />
                Sessão ao vivo
              </div>
              <h2>{aoVivo.titulo}</h2>
              <div className="small" style={{ opacity: 0.9 }}>
                {aoVivo.tipoNome} · {aoVivo.numero}/{aoVivo.ano} · {formatarData(aoVivo.data)}{aoVivo.local ? ` · ${aoVivo.local}` : ''} · Situação: {rotulo('sessaoSituacao', aoVivo.situacao)}
              </div>
            </div>
            <div className="d-flex gap-2 flex-wrap">
              <Link to={`/portal/sessoes/${aoVivo.id}`} className="btn btn-light btn-sm fw-semibold"><i className="bi bi-broadcast me-1" /> Acompanhar</Link>
              <a href={`/painel-plenario/${aoVivo.id}`} target="_blank" rel="noreferrer" className="btn btn-outline-light btn-sm fw-semibold"><i className="bi bi-tv me-1" /> Abrir telão</a>
            </div>
          </section>
        ) : (
          <section className="portal-secao d-flex align-items-center justify-content-between gap-3 flex-wrap">
            <div>
              <h3 className="mb-1"><i className="bi bi-broadcast" /> Nenhuma sessão ao vivo agora</h3>
              <div className="small texto-suave">Acompanhe aqui as próximas sessões e as pautas publicadas.</div>
            </div>
            <span className="etiqueta etiqueta-neutra">Atualizado em {formatarDataHora(dados?.servidorEm)}</span>
          </section>
        )}

        <section className="mb-4">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <h2 className="h5 fw-bold mb-0"><i className="bi bi-calendar-plus me-2" />Próximas sessões</h2>
            <span className="small texto-suave">{proximas.length} agendada(s)</span>
          </div>
          {proximas.length === 0 ? (
            <div className="portal-secao"><Vazio icone="bi-calendar-x" titulo="Nenhuma sessão futura agendada">As próximas sessões aparecerão aqui assim que forem agendadas.</Vazio></div>
          ) : (
            <div className="portal-grid">
              {proximas.map((s) => <CartaoSessao key={s.id} s={s} />)}
            </div>
          )}
        </section>

        {outras.length ? (
          <section className="mb-4">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h2 className="h5 fw-bold mb-0"><i className="bi bi-calendar2-week me-2" />Outras sessões</h2>
            </div>
            <div className="portal-grid">{outras.map((s) => <CartaoSessao key={s.id} s={s} />)}</div>
          </section>
        ) : null}

        <section className="mb-2">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <h2 className="h5 fw-bold mb-0"><i className="bi bi-clock-history me-2" />Sessões realizadas</h2>
            <span className="small texto-suave">{realizadas.length} recente(s)</span>
          </div>
          {realizadas.length === 0 ? (
            <div className="portal-secao"><Vazio icone="bi-journal" titulo="Nenhuma sessão encerrada" /></div>
          ) : (
            <div className="portal-grid">{realizadas.map((s) => <CartaoSessao key={s.id} s={s} />)}</div>
          )}
        </section>
      </main>

      <footer className="portal-rodape">
        <div>{inst.nome || 'Câmara Municipal'} · SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário</div>
        <div className="mt-1">Dados atualizados em {formatarDataHora(dados?.servidorEm)} · <Link to="/portal">Atualizar página</Link> · <Link to="/login">Área administrativa</Link></div>
      </footer>
    </div>
  );
}
