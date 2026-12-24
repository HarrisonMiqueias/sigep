import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useSessaoSocket } from '../../contexts/SocketContext.jsx';
import {
  formatarData, formatarDataHora, formatarHoraCurta, formatarMs, iniciais, rotulo,
} from '../../utils/format.js';
import { AvatarComFallback, Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { CabecalhoPortal } from './Portal.jsx';

const STATUS_PARLAMENTAR = {
  presente: 'Presente',
  ausente: 'Ausente',
  ausente_temporario: 'Saída temporária',
  justificado: 'Justificado',
  licenciado: 'Licenciado',
  pendente: 'Pendente',
};

function contagemVotos(votos) {
  const r = { sim: 0, nao: 0, abstencao: 0 };
  for (const v of votos || []) r[v.voto] = (r[v.voto] || 0) + 1;
  return r;
}

export default function PortalSessao() {
  const { id } = useParams();
  const [painel, setPainel] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [agora, setAgora] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const debounceRef = useRef(null);
  const buscaRef = useRef(false);

  const carregar = useCallback(async (silencioso = true) => {
    if (buscaRef.current) return;
    buscaRef.current = true;
    try {
      const { data } = await api.get(`/publico/sessoes/${id}`);
      setPainel(data);
      const servidor = Date.parse(data.servidorEm || '') || Date.now();
      setOffset(servidor - Date.now());
      setAgora(Date.now());
      setErro('');
    } catch (e) {
      if (!silencioso || !painel) setErro(mensagemErro(e, 'Sessão não encontrada.'));
    } finally {
      buscaRef.current = false;
      setCarregando(false);
    }
  }, [id, painel]);

  useEffect(() => {
    setCarregando(true);
    setPainel(null);
    carregar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const agendar = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => carregar(true), 300);
  }, [carregar]);

  useSessaoSocket({ sessaoId: id, publico: true, ativo: Boolean(id), aoEvento: (nome) => { if (nome !== 'servidor:ola') agendar(); }, aoConectar: agendar });

  useEffect(() => {
    const t = setInterval(() => carregar(true), 10000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  if (carregando && !painel) {
    return <div className="portal-shell"><div className="p-5"><Carregando texto="Carregando sessão..." /></div></div>;
  }

  if (!painel) {
    return (
      <div className="portal-shell">
        <div className="portal-conteudo">
          <div className="portal-secao text-center py-5">
            <i className="bi bi-calendar-x" style={{ fontSize: '2.6rem', color: '#9aa7b8' }} />
            <h2 className="h5 fw-bold mt-3">Sessão não encontrada</h2>
            <p className="texto-suave small">{erro || 'O endereço pode estar incorreto ou a sessão foi removida.'}</p>
            <Link to="/portal" className="btn btn-sigep btn-sm">Voltar ao portal</Link>
          </div>
        </div>
      </div>
    );
  }

  const cfg = painel.configuracao || {};
  const s = painel.sessao;
  const q = painel.quorum || {};
  const pauta = painel.pauta;
  const v = painel.votacao;
  const d = painel.discurso;
  const agoraServidor = agora + offset;
  const aoVivo = ['em_andamento', 'suspensa'].includes(s.situacao);
  const instituicao = {
    nome: cfg.nome_institucional, sigla: cfg.sigla, municipio: cfg.municipio, uf: cfg.uf,
    brasaoUrl: cfg.brasao_url, logoUrl: cfg.logo_url, corPrimaria: cfg.cor_primaria,
  };
  const etapas = painel.etapas || [];
  const etapaAtual = etapas.find((e) => e.chave === s.etapaAtualChave);
  const parlamentares = painel.parlamentares || [];

  return (
    <div className="portal-shell">
      <CabecalhoPortal instituicao={instituicao}>
        <nav className="portal-nav" aria-label="Navegação">
          <Link to="/portal">← Voltar ao portal</Link>
          <Link to="/login">Acesso restrito</Link>
        </nav>
      </CabecalhoPortal>

      <main className="portal-conteudo">
        {erro ? <div className="alert alert-warning py-2 small">{erro}</div> : null}

        <section className="portal-detalhe-topo">
          <div className="d-flex justify-content-between gap-2 flex-wrap align-items-start">
            <div>
              <div className="small text-uppercase fw-bold" style={{ letterSpacing: '.06em', opacity: 0.85 }}>
                {s.tipoNome} · {s.numero}/{s.ano}
              </div>
              <h2>{s.titulo}</h2>
              <p>
                {formatarData(s.data)}{s.horarioPrevisto ? ` às ${formatarHoraCurta(s.horarioPrevisto)}` : ''}
                {s.local ? ` · ${s.local}` : ''}
                {s.presidenteNome ? ` · Presidência: ${s.presidenteNome}` : ''}
              </p>
            </div>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
              {etapaAtual ? <span className="etiqueta etiqueta-escura">{etapaAtual.nome}</span> : null}
              {aoVivo ? (
                <a href={`/painel-plenario/${s.id}`} target="_blank" rel="noreferrer" className="btn btn-light btn-sm fw-semibold">
                  <i className="bi bi-tv me-1" /> Abrir telão
                </a>
              ) : null}
            </div>
          </div>
          <div className="portal-quorum-linha">
            <div className="item">Presentes: <strong>{q.presentes ?? 0}</strong></div>
            <div className="item">Membros: <strong>{q.totalMembros ?? 0}</strong></div>
            <div className="item">Quórum de abertura: <strong>{q.quorumAbertura?.atingido ? 'atingido' : 'não atingido'}</strong></div>
            <div className="item">Quórum de deliberação: <strong>{q.quorumDeliberacao?.atingido ? 'atingido' : 'não atingido'}</strong></div>
            {s.situacao === 'suspensa' ? <div className="item"><i className="bi bi-pause-circle me-1" />Sessão suspensa{s.suspensaoMotivo ? `: ${s.suspensaoMotivo}` : ''}</div> : null}
          </div>
        </section>

        {/* VOTAÇÃO EM DESTAQUE */}
        {v ? (
          <section className="portal-secao" style={{ borderColor: v.status === 'aberta' ? '#1c7c54' : undefined, boxShadow: v.status === 'aberta' ? '0 0 0 2px rgba(28,124,84,.15)' : undefined }}>
            <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap mb-2">
              <h3 className="mb-0">
                <i className="bi bi-check2-square" />
                {v.status === 'aberta' ? 'Votação em andamento' : v.status === 'encerrada' ? 'Última votação' : 'Votação'}
                <StatusBadge valor={v.status} rotulo={rotulo('votacaoStatus', v.status)} />
              </h3>
              {v.status === 'aberta' && v.encerraEm ? (
                <span className="etiqueta etiqueta-alerta mono">
                  <i className="bi bi-hourglass-split me-1" />{formatarMs(Math.max(0, Date.parse(v.encerraEm) - agoraServidor))}
                </span>
              ) : null}
            </div>
            <div className="fw-bold fs-5">{v.titulo}</div>
            <div className="small texto-suave mb-2">
              {rotulo('modalidade', v.modalidade)} · {v.modalidade === 'simbolica' ? 'declarada pela presidência' : v.secreta ? 'secreta' : 'pública'} · {v.turno}º turno{v.emBloco ? ' · em bloco' : ''}
            </div>
            {(v.materias || []).length ? (
              <ul className="small mb-3 ps-3">
                {(v.materias || []).map((m) => <li key={m.materiaId || `${m.numero}-${m.ano}`}><strong>{m.tipoSigla} {m.numero}/{m.ano}</strong> — {m.ementa}</li>)}
              </ul>
            ) : null}

            {v.modalidade === 'simbolica' ? (
              v.status === 'encerrada' && v.resultado?.resultado ? (
                <div className="alert alert-secondary py-2 mb-0"><strong>Resultado declarado:</strong> {rotulo('resultado', v.resultado.resultado)}</div>
              ) : (
                <div className="alert alert-info py-2 mb-0 small">Votação simbólica: o resultado será declarado pela presidência.</div>
              )
            ) : v.secreta ? (
              <div className="alert alert-info py-2 mb-2 small">
                <i className="bi bi-shield-lock me-1" />Votação secreta: são divulgados apenas os totais, sem identificação de como cada parlamentar votou.
              </div>
            ) : null}

            {!v.secreta && v.modalidade === 'nominal' && v.contagem ? (
              <div className="portal-votacao-num mb-3">
                <div className="n sim"><strong>{Number(v.contagem.sim || 0)}</strong><span className="small texto-suave">SIM</span></div>
                <div className="n nao"><strong>{Number(v.contagem.nao || 0)}</strong><span className="small texto-suave">NÃO</span></div>
                <div className="n abst"><strong>{Number(v.contagem.abstencao || 0)}</strong><span className="small texto-suave">ABSTENÇÕES</span></div>
                <div className="n"><strong>{Number(v.contagem.totalVotos || 0)}</strong><span className="small texto-suave">TOTAL DE VOTOS</span></div>
              </div>
            ) : v.secreta && v.contagem ? (
              <div className="portal-votacao-num mb-3">
                <div className="n"><strong>{Number(v.contagem.totalVotos || 0)}</strong><span className="small texto-suave">VOTOS REGISTRADOS</span></div>
                <div className="n"><strong>{Number(v.totais?.totalAptos ?? '—')}</strong><span className="small texto-suave">APTOS</span></div>
              </div>
            ) : null}

            {v.status === 'encerrada' && v.resultado ? (
              <div className="alert alert-secondary py-2 mb-3">
                <div>
                  <strong>Resultado: {rotulo('resultado', v.resultado.resultado)}</strong>
                  {v.resultado.criterio ? <span className="small texto-suave"> · {v.resultado.criterio}</span> : null}
                </div>
                {v.resultado.desempateVoto ? <div className="small">Desempate pelo Presidente: voto {String(v.resultado.desempateVoto).toUpperCase()}.</div> : null}
                {v.resultado.hash ? <div className="small texto-suave mono">Hash: {String(v.resultado.hash).slice(0, 32)}…</div> : null}
              </div>
            ) : null}

            {!v.secreta && v.modalidade === 'nominal' && (v.votos || []).length ? (
              <>
                <div className="small fw-bold text-uppercase texto-suave mb-2">Votos nominais ({v.votos.length})</div>
                <div className="portal-parlamentares">
                  {[...v.votos].sort((a, b) => String(a.nomeParlamentar || '').localeCompare(String(b.nomeParlamentar || ''), 'pt-BR')).map((x) => (
                    <div key={x.vereadorId || x.nomeParlamentar} className="portal-parlamentar" style={{ borderLeftColor: x.voto === 'sim' ? '#2f9e68' : x.voto === 'nao' ? '#c0392b' : '#d9922b', opacity: 1 }}>
                      <AvatarComFallback nome={x.nomeParlamentar} fotoUrl={x.fotoUrl} />
                      <div className="flex-grow-1" style={{ minWidth: 0 }}>
                        <div className="fw-semibold small text-truncate">{x.nomeParlamentar}</div>
                        <div className="small texto-suave">{x.partidoSigla || 'Sem partido'}</div>
                      </div>
                      <span className={`fw-bold small text-${x.voto === 'sim' ? 'success' : x.voto === 'nao' ? 'danger' : 'warning'}`}>{rotulo('voto', x.voto)}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </section>
        ) : null}

        <div className="row g-3">
          <div className="col-lg-7">
            {/* DISCURSO */}
            {d ? (
              <section className="portal-secao">
                <h3><i className="bi bi-mic" /> Pronunciamento em curso</h3>
                <div className="d-flex align-items-center gap-3 flex-wrap">
                  <AvatarComFallback nome={d.nomeParlamentar} fotoUrl={d.fotoUrl} grande />
                  <div className="flex-grow-1">
                    <div className="fw-bold fs-5">{d.nomeParlamentar} {d.partidoSigla ? <span className="small texto-suave">· {d.partidoSigla}</span> : null}</div>
                    <div className="small texto-suave">
                      {d.tipoNome} · Tempo {d.emAndamento ? 'restante' : 'restante (pausado)'}:{' '}
                      <strong className="mono">
                        {formatarMs(Math.max(0, Number(d.restanteMs || 0) - (d.emAndamento ? (agoraServidor - Date.parse(painel.servidorEm || '')) : 0)))}
                      </strong>
                    </div>
                    {d.aparteAtivo ? (
                      <div className="small mt-1"><span className="etiqueta etiqueta-alerta"><i className="bi bi-chat-dots me-1" />Aparte de {d.aparteAtivo.nomeParlamentar}: {formatarMs(Math.max(0, Number(d.aparteAtivo.restanteMs || 0) - (agoraServidor - Date.parse(painel.servidorEm || ''))))}</span></div>
                    ) : null}
                  </div>
                </div>
                {d.proximos?.length ? (
                  <div className="mt-3">
                    <div className="small fw-bold text-uppercase texto-suave mb-1">Próximos oradores</div>
                    <ol className="small mb-0 ps-3">
                      {d.proximos.slice(0, 6).map((p) => <li key={p.id}>{p.nomeParlamentar}{p.partidoSigla ? ` (${p.partidoSigla})` : ''} — {p.tipoNome}</li>)}
                    </ol>
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* PAUTA */}
            <section className="portal-secao">
              <h3><i className="bi bi-list-ol" /> Pauta {pauta ? <StatusBadge valor={pauta.status} rotulo={rotulo('pautaStatus', pauta.status)} /> : null}</h3>
              {!pauta ? (
                <Vazio icone="bi-list-ol" titulo="Pauta ainda não publicada">
                  A ordem do dia será publicada nesta página antes do início da deliberação.
                </Vazio>
              ) : (
                <>
                  {pauta.titulo ? <div className="fw-semibold mb-2">{pauta.titulo}</div> : null}
                  <div className="table-responsive">
                    <table className="table table-sm tabela-compacta align-middle mb-0">
                      <thead><tr><th>#</th><th>Matéria</th><th>Ementa</th><th>Autores</th><th>Situação</th></tr></thead>
                      <tbody>
                        {(pauta.itens || []).map((i) => (
                          <tr key={i.id || i.ordem}>
                            <td className="mono">{i.ordem}º</td>
                            <td><strong>{i.tipoSigla} {i.numero}/{i.ano}</strong></td>
                            <td>{i.ementa}</td>
                            <td className="small">{i.autores || '—'}</td>
                            <td><StatusBadge valor={i.status} rotulo={rotulo('pautaItemStatus', i.status)} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {pauta.publicadaEm ? <div className="small texto-suave mt-2">Publicada em {formatarDataHora(pauta.publicadaEm)}</div> : null}
                </>
              )}
            </section>

            {/* COMUNICADOS */}
            {(painel.ocorrencias || []).length ? (
              <section className="portal-secao">
                <h3><i className="bi bi-megaphone" /> Comunicados da sessão</h3>
                <ul className="mb-0 ps-3 small">
                  {painel.ocorrencias.map((o) => (
                    <li key={o.id} className="mb-1"><span className="texto-suave">{formatarDataHora(o.criadoEm)}</span> — {o.descricao}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* ETAPAS */}
            {etapas.length ? (
              <section className="portal-secao">
                <h3><i className="bi bi-signpost-split" /> Etapas da sessão</h3>
                <div className="etapas-lista">
                  {etapas.map((e) => (
                    <span key={e.id || e.chave} className={`etapa-pill ${e.chave === s.etapaAtualChave ? 'atual' : e.status === 'concluida' ? 'concluida' : ''}`}>
                      {e.nome}
                    </span>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          <div className="col-lg-5">
            <section className="portal-secao">
              <h3><i className="bi bi-people" /> Parlamentares ({parlamentares.length})</h3>
              {parlamentares.length === 0 ? <div className="small texto-suave">Participantes ainda não registrados.</div> : (
                <div className="portal-parlamentares">
                  {[...parlamentares].sort((a, b) => String(a.nomeParlamentar || '').localeCompare(String(b.nomeParlamentar || ''), 'pt-BR')).map((p) => (
                    <div key={p.vereadorId} className={`portal-parlamentar ${p.status}`}>
                      <AvatarComFallback nome={p.nomeParlamentar} fotoUrl={p.fotoUrl} />
                      <div style={{ minWidth: 0 }}>
                        <div className="fw-semibold small text-truncate">{p.nomeParlamentar}</div>
                        <div className="small texto-suave text-truncate">{p.partidoSigla || 'Sem partido'} · {STATUS_PARLAMENTAR[p.status] || p.status}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="small texto-suave mt-2">
                <i className="bi bi-info-circle me-1" />Situação atualizada em tempo real conforme os registros de presença no plenário.
              </div>
            </section>
          </div>
        </div>

      </main>

      <footer className="portal-rodape">
        <div>{instituicao.nome || 'Câmara Municipal'} · SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário</div>
        <div className="mt-1">Dados públicos atualizados em {formatarDataHora(painel.geradoEm || painel.servidorEm)} · <Link to="/portal">Portal</Link></div>
      </footer>
    </div>
  );
}
