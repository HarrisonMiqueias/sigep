import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, mensagemErro } from '../api/client.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { formatarDataHora, formatarMs, formatarSegundos, rotulo } from '../utils/format.js';
import { AvatarComFallback, StatusBadge, Vazio } from './Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from './Ui.jsx';
import { useAlertaTempo } from '../hooks/useSom.js';

function formatarRestante(ms) {
  if (ms <= 0) return '00:00';
  const totalSeg = Math.ceil(ms / 1000);
  const h = Math.floor(totalSeg / 3600);
  const m = Math.floor((totalSeg % 3600) / 60);
  const s = totalSeg % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : formatarSegundos(totalSeg);
}

export default function GestaoDiscursos({ sessaoId, atualizacao = 0, aoMudar }) {
  const { temPermissao } = useAuth();
  const podeOperar = temPermissao('discursos.operar');
  const [dados, setDados] = useState(null);
  const [sessao, setSessao] = useState(null);
  const [estadoSessao, setEstadoSessao] = useState(null);
  const [tipos, setTipos] = useState([]);
  const [vereadores, setVereadores] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [agora, setAgora] = useState(Date.now());
  const [offsetServidor, setOffsetServidor] = useState(0);
  const [inscricao, setInscricao] = useState({ vereadorId: '', tipoDiscursoId: '', tempoSolicitadoSeg: '' });
  const [modalAparte, setModalAparte] = useState(null);
  const [tempoAparte, setTempoAparte] = useState(60);
  const carregandoRef = useRef(false);

  const carregar = useCallback(async () => {
    if (!sessaoId) return;
    carregandoRef.current = true;
    try {
      const [rd, rs] = await Promise.all([
        api.get('/discursos', { params: { sessaoId } }),
        api.get(`/sessoes/${sessaoId}/estado`).catch(() => ({ data: null })),
      ]);
      setDados(rd.data);
      setEstadoSessao(rs.data || null);
      setSessao(rs.data?.sessao || null);
      const agoraLocal = Date.now();
      setOffsetServidor(Date.parse(rd.data.servidorEm) - agoraLocal);
      setAgora(agoraLocal);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar os discursos.'));
    } finally {
      setCarregando(false);
      carregandoRef.current = false;
    }
  }, [sessaoId]);

  useEffect(() => {
    (async () => {
      const [rt, rv] = await Promise.all([
        api.get('/tipos-discursos').catch(() => ({ data: { itens: [] } })),
        api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })),
      ]);
      setTipos((rt.data.itens || []).filter((t) => t.ativo !== false));
      setVereadores(rv.data.itens || []);
    })();
  }, []);

  useEffect(() => { carregar(); }, [carregar, atualizacao]);

  useEffect(() => {
    const timer = setInterval(() => setAgora(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  const executar = async (fn, msg) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await fn();
      if (msg) setSucesso(msg);
      await carregar();
      aoMudar?.();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally { setOcupado(false); }
  };

  const atual = dados?.atual || null;
  const aparte = dados?.aparteAtivo || null;
  const pendentes = dados?.apartesPendentes || [];
  const proximos = dados?.proximos || [];
  const alertas = dados?.alertasSeg || [60, 30];

  const decorridoMs = atual && dados ? Math.max(0, (agora + offsetServidor) - Date.parse(dados.servidorEm)) : 0;
  const restanteAtual = useMemo(() => {
    if (!atual) return 0;
    if (!atual.em_andamento || atual.em_aparte) return Number(atual.restante_ms) || 0;
    return Math.max(0, Number(atual.restante_ms) - decorridoMs);
  }, [atual, decorridoMs]);

  const restanteAparte = aparte && dados
    ? Math.max(0, Number(aparte.restante_ms) - ((agora + offsetServidor) - Date.parse(dados.servidorEm)))
    : 0;

  const emAlerta = atual?.em_andamento && !atual.em_aparte && restanteAtual <= Math.max(...alertas, 0) * 1000 && restanteAtual > 0;
  const esgotado = atual?.em_andamento && !atual.em_aparte && restanteAtual <= 0;
  const sessaoEmAndamento = sessao?.situacao === 'em_andamento';
  const etapaAtualPapel = estadoSessao?.etapaAtualPapel || null;
  const etapaAtualNome = estadoSessao?.etapas?.find((e) => e.chave === (sessao?.etapa_atual_chave || estadoSessao?.sessao?.etapa_atual_chave))?.nome || '—';
  const discursosHabilitados = Boolean(sessaoEmAndamento && etapaAtualPapel === 'encerramento');
  const podeOperarAgora = Boolean(podeOperar && discursosHabilitados);

  useAlertaTempo({
    id: atual?.em_andamento && !atual.em_aparte ? `discurso-${atual.id}` : null,
    restanteMs: restanteAtual,
    limiaresSeg: alertas,
    ativo: Boolean(atual?.em_andamento && !atual.em_aparte),
  });
  useAlertaTempo({
    id: aparte ? `aparte-${aparte.id}` : null,
    restanteMs: restanteAparte,
    limiaresSeg: [],
    ativo: Boolean(aparte),
  });

  const inscrever = async (e) => {
    e.preventDefault();
    if (!inscricao.vereadorId || !inscricao.tipoDiscursoId) {
      setErro('Selecione o parlamentar e o tipo de pronunciamento.');
      return;
    }
    await executar(async () => {
      await api.post('/discursos/inscricoes', {
        sessaoId,
        vereadorId: inscricao.vereadorId,
        tipoDiscursoId: inscricao.tipoDiscursoId,
        tempoSolicitadoSeg: inscricao.tempoSolicitadoSeg === '' ? undefined : Number(inscricao.tempoSolicitadoSeg),
      });
      setInscricao({ vereadorId: '', tipoDiscursoId: '', tempoSolicitadoSeg: '' });
    }, 'Inscrição incluída na fila de pronunciamentos.');
  };

  const iniciar = (inscricaoId) => executar(
    () => api.post('/discursos/iniciar', { inscricaoId }),
    'Pronunciamento iniciado.',
  );

  const mover = async (index, direcao) => {
    const nova = [...proximos];
    const alvo = index + direcao;
    if (alvo < 0 || alvo >= nova.length) return;
    [nova[index], nova[alvo]] = [nova[alvo], nova[index]];
    await executar(() => api.put('/discursos/inscricoes/reordenar', { sessaoId, ids: nova.map((n) => n.id) }), 'Fila reordenada.');
  };

  const confirmarAparte = async (e) => {
    e.preventDefault();
    if (!modalAparte) return;
    await executar(
      () => api.post(`/discursos/apartes/${modalAparte.id}/responder`, { autorizar: true, tempoSeg: Number(tempoAparte) || undefined }),
      'Aparte autorizado.',
    );
    setModalAparte(null);
  };

  if (!sessaoId) return <Vazio icone="bi-mic" titulo="Selecione uma sessão para gerenciar os discursos." />;

  return (
    <div>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      {carregando && !dados ? <div className="small texto-suave mb-2">Carregando painel de discursos...</div> : null}
      {!discursosHabilitados && dados ? (
        <div className="alert alert-warning py-2 small">
          <i className="bi bi-info-circle me-1" />
          {sessao?.situacao !== 'em_andamento'
            ? `O painel de discursos está disponível para operação quando a sessão está em andamento, na etapa de Encerramento (situação atual: ${rotulo('sessaoSituacao', sessao?.situacao)}).`
            : `Os discursos e apartes ficam habilitados na etapa de Encerramento (etapa atual: ${etapaAtualNome}).`}
        </div>
      ) : null}

      <div className="row g-3">
        <div className="col-lg-7">
          <div className="sigep-card mb-3">
            <div className="sigep-card-header">
              <h6><i className="bi bi-mic-fill me-2 text-warning" />Pronunciamento em andamento</h6>
              {atual ? <StatusBadge valor={atual.status} rotulo={atual.em_aparte ? 'Em aparte' : rotulo('discursoStatus', atual.status)} /> : null}
            </div>
            <div className="sigep-card-body">
              {!atual ? (
                <Vazio icone="bi-mic-mute" titulo="Nenhum pronunciamento em andamento">
                  {podeOperarAgora ? 'Inicie o próximo orador da fila ou inscreva um parlamentar.' : 'Os discursos e apartes ficam habilitados na etapa de Encerramento.'}
                </Vazio>
              ) : (
                <>
                  <div className="d-flex align-items-center justify-content-between gap-3 flex-wrap">
                    <div className="d-flex align-items-center gap-3">
                      <AvatarComFallback nome={atual.nome_parlamentar} fotoUrl={atual.foto_url} grande />
                      <div>
                        <div className="fw-bold fs-5">{atual.nome_parlamentar}</div>
                        <div className="small texto-suave">
                          {atual.tipo_nome}{atual.partido_sigla ? ` · ${atual.partido_sigla}` : ''}
                        </div>
                        {atual.materia_numero ? (
                          <div className="small">Matéria: {atual.materia_tipo_sigla} {atual.materia_numero}/{atual.materia_ano}</div>
                        ) : null}
                      </div>
                    </div>
                    <div className="text-end">
                      {apartadoVisual(atual.em_aparte)}
                      <div className={`relogio-discurso ${esgotado ? 'esgotado' : emAlerta ? 'alerta' : ''}`}>{formatarRestante(restanteAtual)}</div>
                      <div className="small texto-suave">
                        {atual.em_andamento ? (atual.em_aparte ? 'Fala pausada para aparte' : 'tempo restante oficial') : 'Fala pausada'} · Total {formatarMs(Number(atual.tempo_total_seg) * 1000)}
                      </div>
                    </div>
                  </div>

                  {aparte ? (
                    <div className="alert alert-warning mt-3 mb-0">
                      <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                        <div>
                          <strong><i className="bi bi-chat-dots me-1" />Aparte em curso: {aparte.nome_parlamentar}</strong>
                          <div className="small">Tempo restante do aparte: <strong className="mono">{formatarRestante(restanteAparte)}</strong></div>
                        </div>
                        {podeOperarAgora ? (
                          <button type="button" className="btn btn-sm btn-dourado" disabled={ocupado} onClick={() => executar(() => api.post(`/discursos/apartes/${aparte.id}/encerrar`, {}), 'Aparte encerrado; fala retomada.')}>
                            Encerrar aparte
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {podeOperarAgora ? (
                    <div className="d-flex gap-2 flex-wrap mt-3">
                      {atual.status === 'em_andamento' && !atual.em_aparte ? (
                        <button type="button" className="btn btn-sm btn-outline-sigep" disabled={ocupado} onClick={() => executar(() => api.post(`/discursos/${atual.id}/pausar`, {}), 'Discurso pausado.')}>
                          <i className="bi bi-pause-fill me-1" /> Pausar
                        </button>
                      ) : null}
                      {atual.status === 'pausado' && !atual.em_aparte ? (
                        <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado} onClick={() => executar(() => api.post(`/discursos/${atual.id}/retomar`, {}), 'Discurso retomado.')}>
                          <i className="bi bi-play-fill me-1" /> Retomar
                        </button>
                      ) : null}
                      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado || atual.em_aparte} onClick={() => executar(() => api.post(`/discursos/${atual.id}/tempo`, { segundos: 30 }), '+30 segundos adicionados.')}>+30s</button>
                      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado || atual.em_aparte} onClick={() => executar(() => api.post(`/discursos/${atual.id}/tempo`, { segundos: 60 }), '+60 segundos adicionados.')}>+1min</button>
                      <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado || atual.em_aparte} onClick={() => executar(() => api.post(`/discursos/${atual.id}/tempo`, { segundos: -30 }), '30 segundos subtraídos.')}>−30s</button>
                      <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado || atual.em_aparte} onClick={() => { if (window.confirm('Encerrar o pronunciamento atual?')) executar(() => api.post(`/discursos/${atual.id}/encerrar`, {}), 'Pronunciamento encerrado.'); }}>
                        <i className="bi bi-stop-fill me-1" /> Encerrar fala
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>

          <div className="sigep-card">
            <div className="sigep-card-header">
              <h6><i className="bi bi-list-ol me-2" />Fila de inscrições</h6>
              <span className="etiqueta etiqueta-neutra">{proximos.length}</span>
            </div>
            <div className="sigep-card-body p-0">
              {proximos.length === 0 ? <div className="p-3 small texto-suave">Ninguém inscrito para falar.</div> : null}
              {proximos.map((p, idx) => (
                <div key={p.id} className="p-3 border-bottom">
                  <div className="d-flex justify-content-between gap-2 align-items-start">
                    <div>
                      <div className="fw-semibold"><span className="texto-suave me-1">{idx + 1}º</span>{p.nome_parlamentar}</div>
                      <div className="small texto-suave">{p.tipo_nome} · {formatarSegundos(p.tempo_seg || p.tempo_solicitado_seg || 0)}{p.partido_sigla ? ` · ${p.partido_sigla}` : ''}</div>
                      {p.materia_numero ? <div className="small">Matéria: {p.materia_tipo_sigla || ''} {p.materia_numero}/{p.materia_ano}</div> : null}
                    </div>
                    {podeOperarAgora ? (
                      <div className="d-flex flex-wrap gap-1 justify-content-end">
                        {idx === 0 ? (
                          <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado || Boolean(atual)} title={atual ? 'Encerre a fala atual primeiro' : 'Iniciar pronunciamento'} onClick={() => iniciar(p.id)}>
                            <i className="bi bi-play-fill" /> Iniciar
                          </button>
                        ) : null}
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado || idx === 0} onClick={() => mover(idx, -1)} title="Subir na fila"><i className="bi bi-arrow-up" /></button>
                        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado || idx === proximos.length - 1} onClick={() => mover(idx, 1)} title="Descer na fila"><i className="bi bi-arrow-down" /></button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} onClick={() => { if (window.confirm(`Cancelar a inscrição de ${p.nome_parlamentar}?`)) executar(() => api.delete(`/discursos/inscricoes/${p.id}`), 'Inscrição cancelada.'); }} title="Cancelar inscrição"><i className="bi bi-x-lg" /></button>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="col-lg-5">
          <div className="sigep-card mb-3">
            <div className="sigep-card-header">
              <h6><i className="bi bi-chat-left-text me-2" />Apartes</h6>
              <span className="etiqueta etiqueta-neutra">{pendentes.length} pendente(s)</span>
            </div>
            <div className="sigep-card-body p-0">
              {pendentes.length === 0 ? <div className="p-3 small texto-suave">Nenhuma solicitação de aparte pendente.</div> : null}
              {pendentes.map((a) => (
                <div key={a.id} className="p-3 border-bottom d-flex align-items-center justify-content-between gap-2 flex-wrap">
                  <div>
                    <strong>{a.nome_parlamentar}</strong> <span className="small texto-suave">solicitou aparte de {a.tempo_seg || 60}s às {formatarDataHora(a.solicitado_em)}</span>
                  </div>
                  {podeOperarAgora ? (
                    <div className="d-flex gap-1">
                      <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado} onClick={() => { setTempoAparte(a.tempo_seg || 60); setModalAparte(a); }}>Autorizar</button>
                      <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} onClick={() => executar(() => api.post(`/discursos/apartes/${a.id}/responder`, { autorizar: false }), 'Aparte negado.')}>Negar</button>
                    </div>
                  ) : null}
                </div>
              ))}
              {aparte ? (
                <div className="p-3 border-top bg-light">
                  <div className="small fw-semibold mb-1">Aparte em curso</div>
                  <div className="small">{aparte.nome_parlamentar} · fala principal pausada automaticamente</div>
                  <div className="fw-bold mt-1">{formatarRestante(restanteAparte)}</div>
                </div>
              ) : null}
            </div>
          </div>

          {podeOperar ? (
            <div className="sigep-card mb-3">
              <div className="sigep-card-header"><h6><i className="bi bi-person-plus me-2" />Inscrever para falar</h6></div>
              <div className="sigep-card-body">
                <form onSubmit={inscrever}>
                  <Campo rotulo="Parlamentar" obrigatorio>
                    <SelectIcone
                      valor={inscricao.vereadorId}
                      aoMudar={(v) => setInscricao((i) => ({ ...i, vereadorId: v }))}
                      placeholder="Selecione..."
                      opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))}
                    />
                  </Campo>
                  <Campo rotulo="Tipo de pronunciamento" obrigatorio>
                    <SelectIcone
                      valor={inscricao.tipoDiscursoId}
                      aoMudar={(v) => setInscricao((i) => ({ ...i, tipoDiscursoId: v }))}
                      placeholder="Selecione..."
                      opcoes={tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (padrão ${formatarSegundos(t.tempo_padrao_seg)})` }))}
                    />
                  </Campo>
                  <Campo rotulo="Tempo solicitado (segundos — opcional)">
                    <input type="number" min="5" max="7200" className="form-control" value={inscricao.tempoSolicitadoSeg} onChange={(e) => setInscricao((i) => ({ ...i, tempoSolicitadoSeg: e.target.value }))} placeholder="Usa o tempo padrão do tipo" />
                  </Campo>
                  {!discursosHabilitados ? (
                    <div className="small texto-suave mb-2"><i className="bi bi-lock me-1" />A inscrição é liberada na etapa de Encerramento.</div>
                  ) : null}
                  <button type="submit" className="btn btn-sigep w-100" disabled={ocupado || !discursosHabilitados}>
                    <i className="bi bi-plus-lg me-1" /> Inscrever na fila
                  </button>
                </form>
              </div>
            </div>
          ) : null}

          {dados?.ultimoEncerrado ? (
            <div className="sigep-card">
              <div className="sigep-card-header"><h6 className="small mb-0">Último pronunciamento encerrado</h6></div>
              <div className="sigep-card-body small">
                <strong>{dados.ultimoEncerrado.nome_parlamentar}</strong> — {dados.ultimoEncerrado.tipo_nome}
                <div className="texto-suave">Utilizado: {formatarSegundos(dados.ultimoEncerrado.tempo_utilizado_seg)} de {formatarSegundos(dados.ultimoEncerrado.tempo_total_seg)}</div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <ModalBase
        aberto={Boolean(modalAparte)}
        titulo="Autorizar aparte"
        aoFechar={() => setModalAparte(null)}
        tamanho="md"
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalAparte(null)} disabled={ocupado}>Cancelar</button>
            <button type="submit" form="form-autorizar-aparte" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Autorizando...' : 'Autorizar aparte'}</button>
          </>
        )}
      >
        <form id="form-autorizar-aparte" onSubmit={confirmarAparte}>
          <p className="small">Parlamentar: <strong>{modalAparte?.nome_parlamentar}</strong></p>
          <Campo rotulo="Tempo do aparte (segundos)" obrigatorio dica="Entre 5 e 600 segundos. A fala principal fica pausada durante o aparte.">
            <input type="number" min="5" max="600" className="form-control" value={tempoAparte} onChange={(e) => setTempoAparte(e.target.value)} />
          </Campo>
        </form>
      </ModalBase>
    </div>
  );
}

function apartadoVisual(emAparte) {
  return emAparte ? <span className="etiqueta etiqueta-alerta">Em aparte</span> : null;
}
