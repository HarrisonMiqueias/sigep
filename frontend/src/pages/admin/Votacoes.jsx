import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarData, formatarDataHora, rotulo } from '../../utils/format.js';
import { Carregando, Pessoa, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const STATUS = [
  { valor: 'preparada', rotulo: 'Preparada' },
  { valor: 'aberta', rotulo: 'Aberta' },
  { valor: 'encerrada', rotulo: 'Encerrada' },
  { valor: 'cancelada', rotulo: 'Cancelada' },
];

function Placar({ sim = 0, nao = 0, abstencao = 0, total, destaque }) {
  const itens = [
    { chave: 'sim', nome: 'SIM', valor: Number(sim || 0), cor: '#1c7c54' },
    { chave: 'nao', nome: 'NÃO', valor: Number(nao || 0), cor: '#b42318' },
    { chave: 'abstencao', nome: 'ABST.', valor: Number(abstencao || 0), cor: '#5b6b82' },
  ];
  const base = Math.max(1, Number(total || 0), itens.reduce((s, i) => s + i.valor, 0));
  return (
    <div className="row g-2">
      {itens.map((i) => (
        <div className="col-4" key={i.chave}>
          <div className="border rounded-3 p-2 text-center">
            <div className="small texto-suave fw-semibold">{i.nome}</div>
            <div className="h4 fw-bold mb-1" style={{ color: i.cor }}>{i.valor}</div>
            <div className="progress" style={{ height: 5 }}>
              <div className="progress-bar" style={{ width: `${(i.valor / base) * 100}%`, background: i.cor }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Votacoes() {
  const { temPermissao } = useAuth();
  const podeAbrir = temPermissao('votacoes.abrir');
  const podeEncerrar = temPermissao('votacoes.encerrar');
  const podeCancelar = temPermissao('votacoes.cancelar');
  const podeDesempate = temPermissao('votacoes.desempate');

  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const [detalheId, setDetalheId] = useState(searchParams.get('detalhe') || '');
  const [detalhe, setDetalhe] = useState(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [erroDetalhe, setErroDetalhe] = useState('');
  const [modalEncerrar, setModalEncerrar] = useState(false);
  const [resultadoManual, setResultadoManual] = useState('aprovada');
  const [modalCancelar, setModalCancelar] = useState(false);
  const [motivoCancelar, setMotivoCancelar] = useState('');
  const [erroModal, setErroModal] = useState('');

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { data } = await api.get('/votacoes', { params: status ? { status } : {} });
      setItens(data.itens || []);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar as votações.'));
    } finally {
      setCarregando(false);
    }
  }, [status]);

  useEffect(() => { carregar(); }, [carregar]);

  const carregarDetalhe = useCallback(async (id) => {
    if (!id) { setDetalhe(null); return; }
    setCarregandoDetalhe(true);
    setErroDetalhe('');
    try {
      const { data } = await api.get(`/votacoes/${id}`);
      setDetalhe(data);
    } catch (e) {
      setErroDetalhe(mensagemErro(e, 'Não foi possível carregar a votação.'));
      setDetalhe(null);
    } finally {
      setCarregandoDetalhe(false);
    }
  }, []);

  useEffect(() => {
    if (detalheId) {
      carregarDetalhe(detalheId);
    } else {
      setDetalhe(null);
    }
  }, [detalheId, carregarDetalhe]);

  const abrirDetalhe = (id) => {
    setDetalheId(id);
    setSearchParams({ detalhe: id }, { replace: true });
  };
  const fecharDetalhe = () => {
    setDetalheId('');
    setDetalhe(null);
    setSearchParams({}, { replace: true });
  };

  const recarregarTudo = async () => {
    await carregar();
    if (detalheId) await carregarDetalhe(detalheId);
  };

  const executar = async (fn, msg) => {
    setErro(''); setSucesso(''); setErroModal(''); setOcupado(true);
    try {
      await fn();
      if (msg) setSucesso(msg);
      await recarregarTudo();
      return true;
    } catch (e) {
      const msg = mensagemErro(e, 'Não foi possível concluir a ação.');
      setErroModal(msg);
      setErro(msg);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const abrir = async () => {
    if (!detalhe) return;
    if (!window.confirm(`Abrir a votação “${detalhe.titulo}” para os tablets?`)) return;
    await executar(() => api.post(`/votacoes/${detalhe.id}/abrir`), 'Votação aberta.');
  };

  const confirmarEncerrar = async (e) => {
    e.preventDefault();
    if (!detalhe) return;
    const corpo = detalhe.modalidade === 'simbolica' ? { resultadoManual } : {};
    const ok = await executar(() => api.post(`/votacoes/${detalhe.id}/encerrar`, corpo), 'Votação encerrada e resultado apurado.');
    if (ok) setModalEncerrar(false);
  };

  const confirmarCancelar = async (e) => {
    e.preventDefault();
    if (!detalhe) return;
    const ok = await executar(() => api.post(`/votacoes/${detalhe.id}/cancelar`, { motivo: motivoCancelar.trim() || null }), 'Votação cancelada.');
    if (ok) { setModalCancelar(false); setMotivoCancelar(''); }
  };

  const desempatar = async (voto) => {
    if (!detalhe) return;
    if (!window.confirm(`Registrar o voto de desempate do Presidente como ${voto === 'sim' ? 'SIM' : 'NÃO'}?`)) return;
    await executar(() => api.post(`/votacoes/${detalhe.id}/desempate`, { voto }), 'Voto de desempate registrado.');
  };

  const resultadoAtual = detalhe?.resultado || null;
  const contagem = detalhe?.contagem || { sim: 0, nao: 0, abstencao: 0, totalVotos: 0 };
  const desempatePendente = Boolean(
    resultadoAtual && resultadoAtual.resultado === 'empate' && !resultadoAtual.desempate_voto,
  );

  const regrasTxt = useMemo(() => {
    if (!detalhe?.regras) return '';
    const r = detalhe.regras;
    const partes = [
      rotulo('maioria', r.tipo_maioria),
      `base: ${rotulo('baseCalculo', r.base_calculo)}`,
      r.permitir_abstencao ? 'abstenção permitida' : 'abstenção não permitida',
      r.quorum_presenca ? `quórum de presença: ${r.quorum_presenca}` : null,
      r.desempate ? `desempate: ${rotulo('desempate', r.desempate)}` : null,
      r.votos_minimos ? `mínimo de votos: ${r.votos_minimos}` : null,
      r.fracao_numerador && r.fracao_denominador ? `fração ${r.fracao_numerador}/${r.fracao_denominador}` : null,
    ].filter(Boolean);
    return partes.join(' · ');
  }, [detalhe]);

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Votações</h1>
          <p>Nominal, secreta, simbólica e em bloco — com apuração e resultado auditável.</p>
        </div>
        <button type="button" className="btn btn-outline-sigep btn-sm" onClick={carregar} disabled={carregando}>
          <i className="bi bi-arrow-clockwise me-1" /> Atualizar
        </button>
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4 col-lg-3">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={status} aoMudar={setStatus} placeholder="Todas as situações" opcoes={STATUS} />
            </div>
            <div className="col-md-8 col-lg-9 small texto-suave">
              Para preparar ou abrir votações vinculadas a uma sessão, use a <strong>Operação da sessão</strong> em Sessões. Votações abertas recebem votos pelos tablets dos parlamentares.
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !itens.length ? <div className="p-4"><Carregando texto="Carregando votações..." /></div> : null}
          {!carregando && itens.length === 0 ? (
            <Vazio icone="bi-check2-square" titulo="Nenhuma votação encontrada">
              As votações são preparadas na operação de cada sessão.
            </Vazio>
          ) : null}
          {itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Votação</th>
                  <th>Sessão</th>
                  <th>Modalidade</th>
                  <th>Situação</th>
                  <th>Resultado</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <div className="fw-semibold small">{v.titulo}</div>
                      <div className="small texto-suave">
                        {v.turno}º turno{v.em_bloco ? ' · em bloco' : ''}{v.secreta ? ' · secreta' : ''}
                        {v.aberta_em ? ` · aberta ${formatarDataHora(v.aberta_em)}` : ''}
                      </div>
                    </td>
                    <td className="small">
                      <Link to={`/admin/sessoes/${v.sessao_id}`} className="text-decoration-none">
                        {v.sessao_numero}/{v.sessao_ano}
                      </Link>
                      <div className="texto-suave">{formatarData(v.sessao_data)}</div>
                    </td>
                    <td className="small">{rotulo('modalidade', v.modalidade)}</td>
                    <td><StatusBadge valor={v.status} rotulo={rotulo('votacaoStatus', v.status)} /></td>
                    <td className="small">
                      {v.resultado ? (
                        <>
                          <StatusBadge valor={v.resultado} rotulo={rotulo('resultado', v.resultado)} />
                          <div className="texto-suave mt-1">SIM {v.sim ?? 0} · NÃO {v.nao ?? 0} · ABST. {v.abstencao ?? 0}</div>
                        </>
                      ) : <span className="texto-suave">—</span>}
                    </td>
                    <td className="text-end">
                      <button type="button" className="btn btn-sm btn-outline-sigep" onClick={() => abrirDetalhe(v.id)}>
                        <i className="bi bi-eye me-1" /> Detalhes
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>

      <ModalBase
        aberto={Boolean(detalheId)}
        titulo={detalhe ? `Votação — ${detalhe.titulo}` : 'Detalhes da votação'}
        aoFechar={fecharDetalhe}
        bloqueado={ocupado}
        tamanho="xl"
      >
        {carregandoDetalhe && !detalhe ? <Carregando texto="Carregando votação..." /> : null}
        {erroDetalhe ? <Feedback erro={erroDetalhe} aoFecharErro={() => setErroDetalhe('')} /> : null}
        {detalhe ? (
          <>
            <Feedback erro={erroModal} aoFecharErro={() => setErroModal('')} />
            <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap mb-3">
              <div>
                <div className="small texto-suave">
                  Sessão {detalhe.sessao_numero}/{detalhe.sessao_ano} · {detalhe.tipo_sessao_sigla} · {rotulo('modalidade', detalhe.modalidade)}
                  {detalhe.secreta ? ' · secreta' : ''} · {detalhe.turno}º turno{detalhe.em_bloco ? ' · em bloco' : ''}
                </div>
                <div className="small texto-suave">
                  {detalhe.aberta_em ? `Aberta em ${formatarDataHora(detalhe.aberta_em)}` : 'Ainda não aberta'}
                  {detalhe.encerra_em ? ` · previsão de encerramento ${formatarDataHora(detalhe.encerra_em)}` : ''}
                  {detalhe.encerrada_em ? ` · encerrada em ${formatarDataHora(detalhe.encerrada_em)}` : ''}
                </div>
                {detalhe.observacao ? <div className="small mt-1">{detalhe.observacao}</div> : null}
              </div>
              <StatusBadge valor={detalhe.status} rotulo={rotulo('votacaoStatus', detalhe.status)} />
            </div>

            {regrasTxt ? <div className="small texto-suave mb-3"><i className="bi bi-sliders me-1" />Regras: {regrasTxt}</div> : null}

            <div className="row g-3">
              <div className="col-lg-7">
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold small mb-2">Matérias votadas</div>
                  <ul className="list-unstyled mb-0">
                    {(detalhe.materias || []).map((mt) => (
                      <li key={`${mt.materia_id}-${mt.ordem}`} className="mb-2">
                        <div className="small fw-semibold">{mt.tipo_sigla} {mt.numero}/{mt.ano}</div>
                        <div className="small texto-suave texto-quebra">{mt.ementa}</div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="border rounded-3 p-3 mb-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <div className="fw-semibold small">{detalhe.resultado ? 'Placar oficial' : 'Contagem em tempo real'}</div>
                    {resultadoAtual ? <StatusBadge valor={resultadoAtual.resultado} rotulo={rotulo('resultado', resultadoAtual.resultado)} /> : null}
                  </div>
                  {detalhe.resultado ? (
                    <Placar sim={detalhe.resultado.sim} nao={detalhe.resultado.nao} abstencao={detalhe.resultado.abstencao} total={detalhe.resultado.total_votos} />
                  ) : (
                    <Placar sim={contagem.sim} nao={contagem.nao} abstencao={contagem.abstencao} total={contagem.totalVotos} />
                  )}
                  <div className="small texto-suave mt-2">
                    Total de votos: <strong>{detalhe.resultado ? detalhe.resultado.total_votos : contagem.totalVotos}</strong>
                    {' · '}Aptos: <strong>{detalhe.resultado ? detalhe.resultado.total_aptos : detalhe.totais?.totalAptos ?? 0}</strong>
                    {' · '}Impedidos: <strong>{detalhe.resultado ? detalhe.resultado.impedidos : detalhe.totais?.impedidos ?? 0}</strong>
                    {' · '}Ausentes: <strong>{detalhe.resultado ? detalhe.resultado.ausentes : detalhe.totais?.ausentes ?? 0}</strong>
                  </div>
                  {resultadoAtual ? (
                    <div className="small texto-suave mt-2">
                      {resultadoAtual.criterio ? <div><strong>Critério:</strong> {resultadoAtual.criterio}</div> : null}
                      {resultadoAtual.minimo_votos != null ? <div><strong>Mínimo de votos:</strong> {resultadoAtual.minimo_votos} (base {resultadoAtual.base_valor ?? '—'})</div> : null}
                      {resultadoAtual.desempate_voto ? <div><strong>Desempate:</strong> voto do Presidente = {resultadoAtual.desempate_voto === 'sim' ? 'SIM' : 'NÃO'}</div> : null}
                      <div className="texto-quebra"><strong>Hash do resultado:</strong> <span className="mono">{resultadoAtual.hash}</span></div>
                    </div>
                  ) : null}
                  {detempatePendente(detalhe, podeDesempate) ? (
                    <div className="d-flex gap-2 mt-3 flex-wrap">
                      <button type="button" className="btn btn-sm btn-success" disabled={ocupado} onClick={() => desempatar('sim')}>
                        <i className="bi bi-check2-circle me-1" /> Desempatar: SIM
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" disabled={ocupado} onClick={() => desempatar('nao')}>
                        <i className="bi bi-x-circle me-1" /> Desempatar: NÃO
                      </button>
                    </div>
                  ) : null}
                  {detempatePendente(detalhe, false) ? (
                    <div className="small texto-suave mt-2">Empate registrado. Aguardando o voto de desempate do Presidente.</div>
                  ) : null}
                </div>

                {Array.isArray(detalhe.votos) ? (
                  <div className="border rounded-3 p-3 mb-3">
                    <div className="fw-semibold small mb-2">Votos nominais públicos ({detalhe.votos.length})</div>
                    {detalhe.votos.length === 0 ? <div className="small texto-suave">Nenhum voto registrado.</div> : (
                      <div className="table-responsive">
                        <table className="table table-sm tabela-compacta mb-0 align-middle">
                          <thead><tr><th>Parlamentar</th><th>Partido</th><th>Voto</th><th>Registrado em</th></tr></thead>
                          <tbody>
                            {detalhe.votos.map((v) => (
                              <tr key={v.vereador_id}>
                                <td className="small">{v.nome_parlamentar}</td>
                                <td className="small">{v.partido_sigla || '—'}</td>
                                <td><span className={`etiqueta ${v.voto === 'sim' ? 'etiqueta-sucesso' : v.voto === 'nao' ? 'etiqueta-perigo' : 'etiqueta-neutra'}`}>{rotulo('voto', v.voto)}</span></td>
                                <td className="small">{formatarDataHora(v.registrado_em)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : null}
                {detalhe.secreta && detalhe.status !== 'preparada' ? (
                  <div className="alert alert-info py-2 small">
                    <i className="bi bi-shield-lock me-1" /> Votação secreta: os votos são armazenados sem vínculo com o parlamentar. Apenas os totais são exibidos.
                  </div>
                ) : null}
              </div>

              <div className="col-lg-5">
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold small mb-2">Participantes ({detalhe.participantes?.length ?? 0})</div>
                  <div style={{ maxHeight: 340, overflowY: 'auto' }}>
                    {(detalhe.participantes || []).map((p) => (
                      <div key={p.id} className="d-flex align-items-center gap-2 py-1 border-bottom">
                        <Pessoa nome={p.nome_parlamentar} sub={`${p.partido_sigla || 'Sem partido'}${p.vaga_numero ? ` · vaga ${p.vaga_numero}` : ''}`} fotoUrl={p.foto_url} />
                        <div className="ms-auto text-end">
                          <StatusBadge valor={p.situacao} rotulo={p.situacao === 'apto' ? 'Apto' : p.situacao === 'impedido' ? 'Impedido' : p.situacao === 'suspenso' ? 'Suspenso' : 'Ausente'} />
                          {p.votou_em ? <div className="small texto-suave">votou {formatarDataHora(p.votou_em)}</div> : null}
                          {p.motivo ? <div className="small texto-suave">{p.motivo}</div> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border rounded-3 p-3">
                  <div className="fw-semibold small mb-2">Histórico de eventos</div>
                  {(detalhe.eventos || []).length === 0 ? <div className="small texto-suave">Nenhum evento.</div> : (
                    <ul className="timeline mb-0">
                      {(detalhe.eventos || []).map((ev) => (
                        <li key={ev.id}>
                          <div className="small fw-semibold">{String(ev.tipo || '').replace(/_/g, ' ')}</div>
                          {ev.dados ? <div className="small texto-suave texto-quebra mono" style={{ fontSize: '.72rem' }}>{JSON.stringify(ev.dados)}</div> : null}
                          <div className="quando">{formatarDataHora(ev.criado_em)}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>

            <div className="d-flex gap-2 flex-wrap justify-content-end mt-3 pt-3 border-top">
              <Link to={`/admin/sessoes/${detalhe.sessao_id}`} className="btn btn-outline-secondary">
                <i className="bi bi-calendar-event me-1" /> Abrir sessão
              </Link>
              {detalhe.status === 'preparada' && podeAbrir ? (
                <button type="button" className="btn btn-sigep" disabled={ocupado} onClick={abrir}>
                  <i className="bi bi-play-fill me-1" /> Abrir votação
                </button>
              ) : null}
              {detalhe.status === 'aberta' && podeEncerrar ? (
                <button type="button" className="btn btn-outline-danger" disabled={ocupado}
                  onClick={() => { setResultadoManual('aprovada'); setErroModal(''); setModalEncerrar(true); }}>
                  <i className="bi bi-stop-fill me-1" /> Encerrar e apurar
                </button>
              ) : null}
              {['preparada', 'aberta'].includes(detalhe.status) && podeCancelar ? (
                <button type="button" className="btn btn-outline-danger" disabled={ocupado}
                  onClick={() => { setMotivoCancelar(''); setErroModal(''); setModalCancelar(true); }}>
                  <i className="bi bi-x-circle me-1" /> Cancelar votação
                </button>
              ) : null}
              <button type="button" className="btn btn-outline-secondary" onClick={fecharDetalhe}>Fechar</button>
            </div>
          </>
        ) : null}
      </ModalBase>

      <ModalBase
        aberto={modalEncerrar}
        titulo="Encerrar votação e apurar resultado"
        aoFechar={() => setModalEncerrar(false)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModalEncerrar(false)}>Voltar</button>
            <button type="submit" form="form-encerrar-votacao" className="btn btn-danger" disabled={ocupado}>
              {ocupado ? 'Apurando...' : 'Encerrar e apurar'}
            </button>
          </>
        )}
      >
        <form id="form-encerrar-votacao" onSubmit={confirmarEncerrar}>
          <Feedback erro={erroModal} aoFecharErro={() => setErroModal('')} />
          {detalhe?.modalidade === 'simbolica' ? (
            <Campo rotulo="Resultado declarado pela presidência" obrigatorio dica="Na votação simbólica o resultado é proclamado pela presidência.">
              <SelectIcone valor={resultadoManual} aoMudar={setResultadoManual}
                opcoes={[{ valor: 'aprovada', rotulo: 'Aprovada' }, { valor: 'rejeitada', rotulo: 'Rejeitada' }]} />
            </Campo>
          ) : (
            <p className="small texto-suave">
              O sistema calculará o resultado conforme as regras configuradas (maioria, base de cálculo, abstenções e impedimentos).
              {detalhe?.secreta ? ' Em votação secreta apenas os totais são utilizados.' : ''}
            </p>
          )}
          <p className="small texto-suave mb-0">Após encerrada, a votação não aceita novos votos e o resultado fica registrado com hash de integridade.</p>
        </form>
      </ModalBase>

      <ModalBase
        aberto={modalCancelar}
        titulo="Cancelar votação"
        aoFechar={() => setModalCancelar(false)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModalCancelar(false)}>Voltar</button>
            <button type="submit" form="form-cancelar-votacao" className="btn btn-danger" disabled={ocupado}>
              {ocupado ? 'Cancelando...' : 'Cancelar votação'}
            </button>
          </>
        )}
      >
        <form id="form-cancelar-votacao" onSubmit={confirmarCancelar}>
          <Feedback erro={erroModal} aoFecharErro={() => setErroModal('')} />
          <div className="alert alert-warning py-2 small">O cancelamento é definitivo. Votações que já possuem votos não podem ser canceladas.</div>
          <Campo rotulo="Motivo do cancelamento">
            <textarea className="form-control" rows="3" maxLength={500} value={motivoCancelar}
              onChange={(e) => setMotivoCancelar(e.target.value)} placeholder="Descreva o motivo (opcional, registrado na auditoria)." />
          </Campo>
        </form>
      </ModalBase>
    </div>
  );
}

function detempatePendente(detalhe, podeDesempate) {
  return Boolean(
    podeDesempate
    && detalhe?.resultado
    && detalhe.resultado.resultado === 'empate'
    && !detalhe.resultado.desempate_voto
    && detalhe.regras?.desempate === 'presidente',
  );
}
