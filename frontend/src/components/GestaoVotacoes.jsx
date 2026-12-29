import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, mensagemErro } from '../api/client.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { formatarDataHora, formatarSegundos, nomeMateria, rotulo } from '../utils/format.js';
import { StatusBadge, Vazio } from './Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone, SimNao } from './Ui.jsx';

const REGRAS_PADRAO = {
  tipo_maioria: 'simples',
  base_calculo: 'membros_legislatura',
  fracao_numerador: '',
  fracao_denominador: '',
  votos_minimos: '',
  permitir_abstencao: true,
  permitir_presidente: true,
  quorum_presenca: '',
  desempate: 'rejeicao',
  descricao: '',
};

const FORM_PADRAO = {
  titulo: '',
  modalidade: 'nominal',
  secreta: false,
  emBloco: false,
  turno: 1,
  votacaoOrigemId: '',
  duracaoSeg: 120,
  observacao: '',
  materiasSel: [],
  regras: { ...REGRAS_PADRAO },
};

function regrasDoBackend(r = {}) {
  return {
    ...REGRAS_PADRAO,
    tipo_maioria: r.tipo_maioria || 'simples',
    base_calculo: r.base_calculo || 'membros_legislatura',
    fracao_numerador: r.fracao_numerador ?? '',
    fracao_denominador: r.fracao_denominador ?? '',
    votos_minimos: r.votos_minimos ?? '',
    permitir_abstencao: r.permitir_abstencao !== false,
    permitir_presidente: r.permitir_presidente !== false,
    quorum_presenca: r.quorum_presenca ?? '',
    desempate: r.desempate || 'rejeicao',
    descricao: r.descricao || '',
  };
}

function prepararRegrasPayload(regras) {
  const out = {
    tipo_maioria: regras.tipo_maioria,
    base_calculo: regras.base_calculo,
    permitir_abstencao: Boolean(regras.permitir_abstencao),
    permitir_presidente: Boolean(regras.permitir_presidente),
    desempate: regras.desempate,
  };
  if (regras.quorum_presenca !== '' && regras.quorum_presenca != null) out.quorum_presenca = Number(regras.quorum_presenca);
  if (regras.fracao_numerador !== '' && regras.fracao_numerador != null) out.fracao_numerador = Number(regras.fracao_numerador);
  if (regras.fracao_denominador !== '' && regras.fracao_denominador != null) out.fracao_denominador = Number(regras.fracao_denominador);
  if (regras.votos_minimos !== '' && regras.votos_minimos != null) out.votos_minimos = Number(regras.votos_minimos);
  if (regras.descricao) out.descricao = regras.descricao;
  return out;
}

function FormRegras({ regras, aoMudar, modalidade }) {
  const set = (campo, valor) => aoMudar({ ...regras, [campo]: valor });
  return (
    <div className="border rounded-3 p-3 bg-light">
      <div className="fw-bold small text-uppercase texto-suave mb-2">Regras de apuração</div>
      <div className="row g-2">
        <Campo rotulo="Tipo de maioria" className="col-md-4">
          <SelectIcone
            valor={regras.tipo_maioria}
            aoMudar={(v) => set('tipo_maioria', v)}
            opcoes={[
              { valor: 'simples', rotulo: 'Maioria simples' },
              { valor: 'absoluta', rotulo: 'Maioria absoluta' },
              { valor: 'qualificada', rotulo: 'Maioria qualificada (fração)' },
              { valor: 'quorum_especifico', rotulo: 'Quórum específico (votos mínimos)' },
            ]}
          />
        </Campo>
        <Campo rotulo="Base de cálculo" className="col-md-4">
          <SelectIcone
            valor={regras.base_calculo}
            aoMudar={(v) => set('base_calculo', v)}
            opcoes={[
              { valor: 'membros_legislatura', rotulo: 'Membros da legislatura' },
              { valor: 'presentes', rotulo: 'Presentes/aptos' },
              { valor: 'aptos', rotulo: 'Aptos na votação' },
            ]}
          />
        </Campo>
        <Campo rotulo="Desempate" className="col-md-4">
          <SelectIcone
            valor={regras.desempate}
            aoMudar={(v) => set('desempate', v)}
            opcoes={[
              { valor: 'rejeicao', rotulo: 'Empate rejeita' },
              { valor: 'aprovacao', rotulo: 'Empate aprova' },
              { valor: 'presidente', rotulo: 'Voto do Presidente' },
            ]}
          />
        </Campo>
        {regras.tipo_maioria === 'qualificada' ? (
          <>
            <Campo rotulo="Fração — numerador" className="col-6 col-md-3" dica="Ex.: 2 para 2/3.">
              <input type="number" min="1" className="form-control" value={regras.fracao_numerador} onChange={(e) => set('fracao_numerador', e.target.value)} />
            </Campo>
            <Campo rotulo="Fração — denominador" className="col-6 col-md-3">
              <input type="number" min="1" className="form-control" value={regras.fracao_denominador} onChange={(e) => set('fracao_denominador', e.target.value)} />
            </Campo>
          </>
        ) : null}
        {regras.tipo_maioria === 'quorum_especifico' ? (
          <Campo rotulo="Votos mínimos" className="col-6 col-md-3">
            <input type="number" min="1" className="form-control" value={regras.votos_minimos} onChange={(e) => set('votos_minimos', e.target.value)} />
          </Campo>
        ) : null}
        <Campo rotulo="Quórum específico de presença" className="col-md-4" dica="Mínimo de presentes para abrir (vazio = sem exigência extra).">
          <input type="number" min="1" className="form-control" placeholder="Opcional" value={regras.quorum_presenca} onChange={(e) => set('quorum_presenca', e.target.value)} />
        </Campo>
        <div className="col-12 d-flex flex-wrap gap-4 pt-1">
          <label className="d-flex align-items-center gap-2 small fw-semibold">
            <SimNao valor={regras.permitir_abstencao} aoMudar={(v) => set('permitir_abstencao', v)} disabled={modalidade === 'simbolica'} /> Permitir abstenção
          </label>
          <label className="d-flex align-items-center gap-2 small fw-semibold">
            <SimNao valor={regras.permitir_presidente} aoMudar={(v) => set('permitir_presidente', v)} /> Presidente vota
          </label>
        </div>
      </div>
    </div>
  );
}

export default function GestaoVotacoes({ sessaoId, atualizacao = 0, aoMudar, embutido = false }) {
  const { temPermissao } = useAuth();
  const [votacoes, setVotacoes] = useState([]);
  const [sessao, setSessao] = useState(null);
  const [estadoSessao, setEstadoSessao] = useState(null);
  const [materias, setMaterias] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modalForm, setModalForm] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_PADRAO);
  const [salvando, setSalvando] = useState(false);
  const [detalhe, setDetalhe] = useState(null);
  const [modalDetalhe, setModalDetalhe] = useState(false);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [modalEncerrar, setModalEncerrar] = useState(null);
  const [encerrarForm, setEncerrarForm] = useState({ resultadoManual: '', motivo: '' });
  const [modalCancelar, setModalCancelar] = useState(null);
  const [cancelarMotivo, setCancelarMotivo] = useState('');
  const [modalDesempate, setModalDesempate] = useState(null);
  const [desempateVoto, setDesempateVoto] = useState('sim');
  const [modalImpedir, setModalImpedir] = useState(null);
  const [impedirMotivo, setImpedirMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const podePreparar = temPermissao('votacoes.preparar');
  const podeAbrir = temPermissao('votacoes.abrir');
  const podeEncerrar = temPermissao('votacoes.encerrar');
  const podeCancelar = temPermissao('votacoes.cancelar');
  const podeDesempatar = temPermissao('votacoes.desempate');
  const podeImpedir = temPermissao('votacoes.impedir');

  const carregar = useCallback(async () => {
    if (!sessaoId) return;
    try {
      const [rv, rs, rm] = await Promise.all([
        api.get('/votacoes', { params: { sessaoId } }),
        api.get(`/sessoes/${sessaoId}/estado`).catch(() => ({ data: null })),
        podePreparar ? api.get('/materias', { params: { limite: 100 } }).catch(() => ({ data: { itens: [] } })) : Promise.resolve({ data: { itens: [] } }),
      ]);
      setVotacoes(rv.data.itens || []);
      setEstadoSessao(rs.data || null);
      setSessao(rs.data?.sessao || null);
      setMaterias(rm.data.itens || []);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar as votações.'));
    } finally {
      setCarregando(false);
    }
  }, [sessaoId, podePreparar]);

  useEffect(() => { carregar(); }, [carregar, atualizacao]);

  const recarregarDetalhe = useCallback(async (id) => {
    if (!id) return;
    try {
      setCarregandoDetalhe(true);
      const { data } = await api.get(`/votacoes/${id}`);
      setDetalhe(data);
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setCarregandoDetalhe(false);
    }
  }, []);

  useEffect(() => {
    if (modalDetalhe && detalhe?.id) recarregarDetalhe(detalhe.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atualizacao]);

  const abrirDetalhe = async (id) => {
    setDetalhe(null);
    setModalDetalhe(true);
    await recarregarDetalhe(id);
  };

  const recarregarTudo = async (idDetalhe = null) => {
    await carregar();
    if (modalDetalhe && (idDetalhe || detalhe?.id)) await recarregarDetalhe(idDetalhe || detalhe.id);
    aoMudar?.();
  };

  const abrirNovo = () => {
    setEditando(null);
    setForm({
      ...FORM_PADRAO,
      titulo: '',
      regras: { ...REGRAS_PADRAO },
      votacaoOrigemId: '',
      materiasSel: [],
    });
    setErro('');
    setSucesso('');
    setModalForm(true);
  };

  const abrirEdicao = (v) => {
    setEditando(v);
    setForm({
      ...FORM_PADRAO,
      titulo: v.titulo || '',
      modalidade: v.modalidade || 'nominal',
      secreta: Boolean(v.secreta),
      emBloco: Boolean(v.em_bloco),
      turno: v.turno || 1,
      votacaoOrigemId: v.votacao_origem_id || '',
      duracaoSeg: v.duracao_seg ?? '',
      observacao: v.observacao || '',
      materiasSel: [],
      regras: regrasDoBackend(v.regras),
    });
    setErro('');
    setSucesso('');
    setModalForm(true);
  };

  const salvarForm = async (e) => {
    e.preventDefault();
    setErro('');
    if (!editando && !form.materiasSel.length) {
      setErro('Selecione ao menos uma matéria para a votação.');
      return;
    }
    if (form.modalidade === 'nominal' && form.turno === 2 && !form.votacaoOrigemId) {
      setErro('Informe a votação de 1º turno de origem.');
      return;
    }
    if (form.modalidade === 'simbolica' && form.secreta) {
      setErro('Votação simbólica não pode ser secreta.');
      return;
    }
    setSalvando(true);
    try {
      const payloadBase = {
        titulo: form.titulo || undefined,
        modalidade: form.modalidade,
        secreta: form.modalidade === 'simbolica' ? false : Boolean(form.secreta),
        emBloco: Boolean(form.emBloco),
        duracaoSeg: form.duracaoSeg === '' ? null : Number(form.duracaoSeg),
        observacao: form.observacao || null,
        regras: prepararRegrasPayload(form.regras),
      };
      if (editando) {
        await api.put(`/votacoes/${editando.id}`, payloadBase);
        setSucesso('Preparação da votação atualizada.');
      } else {
        const payload = {
          ...payloadBase,
          sessaoId,
          turno: Number(form.turno),
          votacaoOrigemId: Number(form.turno) === 2 ? form.votacaoOrigemId : undefined,
          materias: form.materiasSel.map((m) => ({ materiaId: m.materiaId, pautaItemId: m.pautaItemId || undefined })),
        };
        const { data } = await api.post('/votacoes', payload);
        setSucesso('Votação preparada com sucesso.');
        setModalForm(false);
        await recarregarTudo();
        abrirDetalhe(data.id);
        return;
      }
      setModalForm(false);
      await recarregarTudo();
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível salvar a votação.'));
    } finally {
      setSalvando(false);
    }
  };

  const abrirVotacao = async (v) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await api.post(`/votacoes/${v.id}/abrir`, {});
      setSucesso(`Votação "${v.titulo}" aberta.`);
      await recarregarTudo(v.id);
    } catch (e) {
      setErro(mensagemErro(e));
    } finally { setOcupado(false); }
  };

  const confirmarEncerrar = async (e) => {
    e.preventDefault();
    setErro('');
    const v = modalEncerrar;
    if (!v) return;
    if (v.modalidade === 'simbolica' && !encerrarForm.resultadoManual) {
      setErro('Em votação simbólica, informe o resultado declarado pela presidência.');
      return;
    }
    setOcupado(true);
    try {
      await api.post(`/votacoes/${v.id}/encerrar`, {
        resultadoManual: v.modalidade === 'simbolica' ? encerrarForm.resultadoManual : undefined,
        motivo: encerrarForm.motivo || undefined,
      });
      setSucesso('Votação encerrada e resultado apurado.');
      setModalEncerrar(null);
      await recarregarTudo(v.id);
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível encerrar a votação.'));
    } finally { setOcupado(false); }
  };

  const confirmarCancelar = async (e) => {
    e.preventDefault();
    setErro('');
    const v = modalCancelar;
    if (!v) return;
    if (cancelarMotivo.trim().length < 5) {
      setErro('Informe o motivo do cancelamento (mínimo 5 caracteres).');
      return;
    }
    setOcupado(true);
    try {
      await api.post(`/votacoes/${v.id}/cancelar`, { motivo: cancelarMotivo.trim() });
      setSucesso('Votação cancelada.');
      setModalCancelar(null);
      setCancelarMotivo('');
      if (detalhe?.id === v.id) setModalDetalhe(false);
      await recarregarTudo();
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível cancelar a votação.'));
    } finally { setOcupado(false); }
  };

  const confirmarDesempate = async (e) => {
    e.preventDefault();
    setErro('');
    const v = modalDesempate;
    if (!v) return;
    setOcupado(true);
    try {
      await api.post(`/votacoes/${v.id}/desempate`, { voto: desempateVoto });
      setSucesso(`Desempate registrado: ${desempateVoto === 'sim' ? 'APROVADA' : 'REJEITADA'}.`);
      setModalDesempate(null);
      await recarregarTudo(v.id);
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível registrar o desempate.'));
    } finally { setOcupado(false); }
  };

  const confirmarImpedimento = async (e) => {
    e.preventDefault();
    setErro('');
    const info = modalImpedir;
    if (!info) return;
    if (info.impedido && impedirMotivo.trim().length < 5) {
      setErro('Informe o motivo do impedimento (mínimo 5 caracteres).');
      return;
    }
    setOcupado(true);
    try {
      await api.post(`/votacoes/${info.votacaoId}/impedimentos`, {
        vereadorId: info.participante.vereador_id,
        impedido: info.impedido,
        motivo: info.impedido ? impedirMotivo.trim() : undefined,
      });
      setSucesso(info.impedido ? 'Impedimento registrado.' : 'Impedimento liberado.');
      setModalImpedir(null);
      setImpedirMotivo('');
      await recarregarTudo(info.votacaoId);
    } catch (err) {
      setErro(mensagemErro(err, 'Não foi possível alterar o impedimento.'));
    } finally { setOcupado(false); }
  };

  const origensTurno2 = useMemo(
    () => votacoes.filter((v) => (v.turno || 1) === 1 && v.status === 'encerrada' && v.modalidade === 'nominal'),
    [votacoes],
  );

  const toggleMateria = (m) => {
    setForm((f) => {
      const existe = f.materiasSel.some((x) => x.materiaId === m.id);
      return {
        ...f,
        materiasSel: existe
          ? f.materiasSel.filter((x) => x.materiaId !== m.id)
          : [...f.materiasSel, { materiaId: m.id, pautaItemId: null }],
      };
    });
  };

  const sessaoEmAndamento = sessao?.situacao === 'em_andamento';
  const etapaAtualPapel = estadoSessao?.etapaAtualPapel || null;
  const podePrepararNestaSessao = Boolean(
    sessaoEmAndamento
    && etapaAtualPapel === 'ordem_do_dia'
    && estadoSessao?.presencaCompleta === true,
  );
  const podeAbrirNaEtapa = Boolean(sessaoEmAndamento && etapaAtualPapel === 'ordem_do_dia');
  let motivoPreparacao = null;
  if (sessao && !sessaoEmAndamento) {
    motivoPreparacao = 'A preparação de votações fica disponível com a sessão em andamento, na etapa Ordem do Dia.';
  } else if (sessao && etapaAtualPapel && etapaAtualPapel !== 'ordem_do_dia') {
    motivoPreparacao = 'A preparação de votações será liberada na etapa Ordem do Dia, após o registro de presença de todos os parlamentares.';
  } else if (sessao && estadoSessao && estadoSessao.presencaCompleta !== true) {
    motivoPreparacao = 'Registre a presença ou justificativa de ausência de todos os parlamentares para liberar a preparação da votação.';
  }
  const materiasDisponiveis = useMemo(
    () => materias.filter((m) => !['aprovada', 'rejeitada', 'arquivada', 'retirada'].includes(m.situacao)),
    [materias],
  );
  const aberta = votacoes.find((v) => v.status === 'aberta');

  return (
    <div>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          {!embutido ? <h2 className="h6 fw-bold mb-0">Votações da sessão</h2> : null}
          <span className="small texto-suave">{votacoes.length} votação(ões) — {aberta ? '1 aberta no momento' : 'nenhuma aberta'}.</span>
        </div>
        {podePreparar ? (
          <button
            type="button"
            className="btn btn-sigep btn-sm"
            disabled={ocupado || !podePrepararNestaSessao}
            title={podePrepararNestaSessao ? 'Preparar votação' : (motivoPreparacao || 'Disponível na etapa Ordem do Dia.')}
            onClick={abrirNovo}
          >
            <i className="bi bi-plus-lg me-1" /> Preparar votação
          </button>
        ) : null}
      </div>

      {podePreparar && !podePrepararNestaSessao && motivoPreparacao ? (
        <div className="alert alert-info py-2 small mb-3">
          <i className="bi bi-info-circle me-1" />{motivoPreparacao}
        </div>
      ) : null}

      {carregando ? <div className="texto-suave small">Carregando votações...</div> : null}
      {!carregando && !votacoes.length ? (
        <Vazio icone="bi-check2-square" titulo="Nenhuma votação preparada">
          {podePreparar ? 'Use “Preparar votação” para configurar uma deliberação nesta sessão.' : 'Aguarde a preparação das votações pela equipe.'}
        </Vazio>
      ) : null}

      <div className="d-grid gap-3">
        {votacoes.map((v) => {
          const simbolica = v.modalidade === 'simbolica';
          const empatePendente = v.status === 'encerrada' && v.resultado === 'empate' && v.desempate === 'presidente' && !v.desempate_voto;
          return (
            <div key={v.id} className={`votacao-card ${v.status === 'aberta' ? 'aberta' : ''} ${v.status === 'preparada' ? 'preparada' : ''}`}>
              <div className="d-flex justify-content-between gap-2 flex-wrap align-items-start">
                <div style={{ minWidth: 220, flex: 1 }}>
                  <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                    <StatusBadge valor={v.status} />
                    <span className="etiqueta etiqueta-neutra">{rotulo('modalidade', v.modalidade)}</span>
                    {simbolica ? null : <span className="etiqueta etiqueta-neutra">{v.secreta ? 'Secreta' : 'Pública'}</span>}
                    {v.em_bloco ? <span className="etiqueta etiqueta-info">Em bloco</span> : null}
                    <span className="etiqueta etiqueta-neutra">{v.turno}º turno</span>
                    {v.resultado ? <StatusBadge valor={v.resultado} rotulo={`Resultado: ${rotulo('resultado', v.resultado)}`} /> : null}
                  </div>
                  <div className="fw-bold">{v.titulo}</div>
                  <div className="small texto-suave">
                    {(v.materias || []).map((m) => nomeMateria(m)).join(' • ') || 'Sem matérias vinculadas'}
                  </div>
                  {(v.materias || []).length ? (
                    <div className="small mt-1" style={{ maxWidth: 720 }}>
                      {(v.materias || []).map((m) => <div key={m.materiaId || m.materia_id}>— {m.ementa}</div>)}
                    </div>
                  ) : null}
                </div>
                <div className="d-flex flex-column gap-1 align-items-end">
                  <div className="d-flex gap-1 flex-wrap justify-content-end">
                    <button type="button" className="btn btn-sm btn-outline-sigep" onClick={() => abrirDetalhe(v.id)}>
                      <i className="bi bi-eye me-1" /> Detalhes
                    </button>
                    {podePreparar && v.status === 'preparada' ? (
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(v)}>
                        <i className="bi bi-pencil me-1" /> Editar
                      </button>
                    ) : null}
                    {podeAbrir && v.status === 'preparada' ? (
                      <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado || !podeAbrirNaEtapa}
                        title={podeAbrirNaEtapa ? 'Abrir votação' : 'A votação só pode ser aberta na etapa Ordem do Dia.'}
                        onClick={() => abrirVotacao(v)}>
                        <i className="bi bi-play-fill me-1" /> Abrir votação
                      </button>
                    ) : null}
                    {podeEncerrar && v.status === 'aberta' ? (
                      <button type="button" className="btn btn-sm btn-dourado" onClick={() => { setEncerrarForm({ resultadoManual: '', motivo: '' }); setModalEncerrar(v); }}>
                        <i className="bi bi-stop-fill me-1" /> Encerrar
                      </button>
                    ) : null}
                    {podeDesempatar && empatePendente ? (
                      <button type="button" className="btn btn-sm btn-dourado" onClick={() => { setDesempateVoto('sim'); setModalDesempate(v); }}>
                        <i className="bi bi-shuffle me-1" /> Desempate
                      </button>
                    ) : null}
                    {podeCancelar && ['preparada', 'aberta'].includes(v.status) ? (
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { setCancelarMotivo(''); setModalCancelar(v); }}>
                        Cancelar
                      </button>
                    ) : null}
                  </div>
                  {v.status === 'aberta' && v.encerra_em ? (
                    <span className="small texto-suave"><i className="bi bi-hourglass-split me-1" />Encerra em {formatarDataHora(v.encerra_em)}</span>
                  ) : null}
                  {v.resultado ? (
                    <span className="small texto-suave">SIM {Number(v.sim || 0)} · NÃO {Number(v.nao || 0)} · ABST. {Number(v.abstencao || 0)}</span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal de preparação/edição */}
      <ModalBase
        aberto={modalForm}
        titulo={editando ? 'Editar preparação da votação' : 'Preparar nova votação'}
        aoFechar={() => setModalForm(false)}
        bloqueado={salvando}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModalForm(false)}>Cancelar</button>
            <button type="submit" form="form-votacao" className="btn btn-sigep" disabled={salvando}>
              {salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Preparar votação'}
            </button>
          </>
        )}
      >
        <form id="form-votacao" onSubmit={salvarForm}>
          <div className="row g-2">
            <Campo rotulo="Título (opcional)" className="col-md-8" dica="Se vazio, o sistema gera o título a partir das matérias.">
              <input className="form-control" maxLength={240} value={form.titulo} onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))} />
            </Campo>
            <Campo rotulo="Duração (segundos)" className="col-md-4" dica="5 a 7200; vazio = sem cronômetro.">
              <input type="number" min="5" max="7200" className="form-control" value={form.duracaoSeg} onChange={(e) => setForm((f) => ({ ...f, duracaoSeg: e.target.value }))} />
            </Campo>
            <Campo rotulo="Modalidade" className="col-md-4">
              <SelectIcone
                valor={form.modalidade}
                aoMudar={(v) => setForm((f) => ({ ...f, modalidade: v, secreta: v === 'simbolica' ? false : f.secreta, turno: v === 'simbolica' ? 1 : f.turno }))}
                opcoes={[{ valor: 'nominal', rotulo: 'Nominal (voto por parlamentar)' }, { valor: 'simbolica', rotulo: 'Simbólica (resultado declarado)' }]}
              />
            </Campo>
            <Campo rotulo="Turno" className="col-md-4">
              <SelectIcone
                valor={String(form.turno)}
                aoMudar={(v) => setForm((f) => ({ ...f, turno: Number(v), votacaoOrigemId: Number(v) === 2 ? f.votacaoOrigemId : '' }))}
                opcoes={[{ valor: '1', rotulo: '1º turno' }, { valor: '2', rotulo: '2º turno' }]}
              />
            </Campo>
            <div className="col-md-4 d-flex align-items-end gap-4 pb-3">
              <label className="d-flex align-items-center gap-2 small fw-semibold">
                <SimNao valor={form.emBloco} aoMudar={(v) => setForm((f) => ({ ...f, emBloco: v }))} /> Votação em bloco
              </label>
              {form.modalidade === 'nominal' ? (
                <label className="d-flex align-items-center gap-2 small fw-semibold" title="Na votação secreta o voto não é associado ao parlamentar.">
                  <SimNao valor={form.secreta} aoMudar={(v) => setForm((f) => ({ ...f, secreta: v }))} /> Secreta
                </label>
              ) : null}
            </div>
            {form.turno === 2 && !editando ? (
              <Campo rotulo="Votação de 1º turno (origem)" className="col-12" obrigatorio dica="A origem precisa estar encerrada.">
                <SelectIcone
                  valor={form.votacaoOrigemId}
                  aoMudar={(v) => setForm((f) => ({ ...f, votacaoOrigemId: v }))}
                  placeholder="Selecione a votação encerrada de 1º turno"
                  opcoes={origensTurno2.map((v) => ({ valor: v.id, rotulo: `${v.titulo} — ${rotulo('resultado', v.resultado)}` }))}
                />
              </Campo>
            ) : null}

            {!editando ? (
              <div className="col-12">
                <div className="fw-semibold small mb-1">Matérias <span className="text-danger">*</span></div>
                <div className="border rounded-3" style={{ maxHeight: 230, overflowY: 'auto' }}>
                  {materiasDisponiveis.length === 0 ? <div className="p-3 small texto-suave">Nenhuma matéria disponível para votação (aprovadas, rejeitadas, arquivadas e retiradas não são exibidas).</div> : null}
                  {materiasDisponiveis.map((m) => {
                    const marcada = form.materiasSel.some((x) => x.materiaId === m.id);
                    return (
                      <label key={m.id} className="d-flex gap-2 align-items-start p-2 border-bottom small" style={{ cursor: 'pointer', background: marcada ? '#eef4fb' : '#fff' }}>
                        <input type="checkbox" className="form-check-input mt-1" checked={marcada} onChange={() => toggleMateria(m)} />
                        <span>
                          <strong>{nomeMateria(m)}</strong> <span className="texto-suave">— {rotulo('materiaSituacao', m.situacao)}</span>
                          <div className="texto-suave">{m.ementa}</div>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {form.materiasSel.length > 1 && !form.emBloco ? (
                  <div className="form-text text-warning-emphasis">Atenção: mais de uma matéria normalmente exige votação em bloco.</div>
                ) : null}
              </div>
            ) : null}
            <Campo rotulo="Observação" className="col-12">
              <textarea className="form-control" rows="2" maxLength={2000} value={form.observacao} onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))} />
            </Campo>
          </div>
          <FormRegras regras={form.regras} modalidade={form.modalidade} aoMudar={(r) => setForm((f) => ({ ...f, regras: r }))} />
        </form>
      </ModalBase>

      {/* Modal de detalhes */}
      <ModalBase
        aberto={modalDetalhe}
        titulo={detalhe ? `Votação — ${detalhe.titulo}` : 'Votação'}
        aoFechar={() => setModalDetalhe(false)}
        tamanho="xl"
      >
        {carregandoDetalhe && !detalhe ? <div className="texto-suave small">Carregando...</div> : null}
        {detalhe ? (
          <div>
            <div className="d-flex gap-2 flex-wrap align-items-center mb-3">
              <StatusBadge valor={detalhe.status} />
              <span className="etiqueta etiqueta-neutra">{rotulo('modalidade', detalhe.modalidade)}</span>
              <span className="etiqueta etiqueta-neutra">{detalhe.secreta ? 'Secreta' : detalhe.modalidade === 'nominal' ? 'Pública' : 'Sem urna eletrônica'}</span>
              <span className="etiqueta etiqueta-neutra">{detalhe.turno}º turno</span>
              {detalhe.em_bloco ? <span className="etiqueta etiqueta-info">Em bloco</span> : null}
              {detalhe.resultado ? <StatusBadge valor={detalhe.resultado} rotulo={rotulo('resultado', detalhe.resultado)} /> : null}
            </div>

            <div className="row g-3 mb-3">
              <div className="col-lg-7">
                <div className="small texto-suave text-uppercase fw-bold">Matérias</div>
                {(detalhe.materias || []).map((m) => (
                  <div key={m.materia_id} className="mb-1">
                    <strong>{m.tipo_sigla} {m.numero}/{m.ano}</strong> — {m.ementa}
                  </div>
                ))}
                <div className="small texto-suave mt-2">
                  Aberta em {formatarDataHora(detalhe.aberta_em)} · Encerra em {formatarDataHora(detalhe.encerra_em)} · Encerrada em {formatarDataHora(detalhe.encerrada_em)}
                </div>
                {detalhe.observacao ? <div className="small mt-1"><strong>Observação:</strong> {detalhe.observacao}</div> : null}
              </div>
              <div className="col-lg-5">
                <div className="placar mb-2">
                  <div className="placar-item sim"><strong>{Number(detalhe.contagem?.sim || 0)}</strong><span>Sim</span></div>
                  <div className="placar-item nao"><strong>{Number(detalhe.contagem?.nao || 0)}</strong><span>Não</span></div>
                  <div className="placar-item abst"><strong>{Number(detalhe.contagem?.abstencao || 0)}</strong><span>Abstenção</span></div>
                  <div className="placar-item"><strong>{Number(detalhe.contagem?.totalVotos || 0)}</strong><span>Total</span></div>
                </div>
                <div className="small texto-suave">
                  Aptos: {detalhe.totais?.totalAptos ?? '—'} · Impedidos: {detalhe.totais?.impedidos ?? '—'} · Ausentes: {detalhe.totais?.ausentes ?? '—'} · Membros: {detalhe.totais?.totalMembros ?? '—'}
                </div>
              </div>
            </div>

            {detalhe.resultado ? (
              <div className="alert alert-secondary py-2 mb-3">
                <div className="small">
                  <strong>Critério:</strong> {detalhe.resultado.criterio || '—'}
                </div>
                {detalhe.resultado.desempate_voto ? (
                  <div className="small mt-1"><strong>Desempate:</strong> voto {String(detalhe.resultado.desempate_voto).toUpperCase()} do Presidente.</div>
                ) : null}
                <div className="small texto-suave mt-1">
                  Mínimo de votos: {detalhe.resultado.minimo_votos ?? '—'} · Base: {detalhe.resultado.base_valor ?? '—'} · Quórum exigido: {detalhe.resultado.quorum_exigido ?? '—'}
                </div>
              </div>
            ) : null}

            <div className="row g-3">
              <div className="col-lg-7">
                <div className="fw-bold small text-uppercase texto-suave mb-2">Participantes ({detalhe.participantes?.length || 0})</div>
                <div className="table-responsive border rounded-3" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  <table className="table table-sm tabela-compacta mb-0">
                    <thead><tr><th>Parlamentar</th><th>Situação</th><th>Voto</th><th>Registro</th></tr></thead>
                    <tbody>
                      {(detalhe.participantes || []).map((p) => {
                        const voto = (detalhe.votos || []).find((x) => x.vereador_id === p.vereador_id)?.voto;
                        const podeAlterar = podeImpedir && ['preparada', 'aberta'].includes(detalhe.status);
                        return (
                          <tr key={p.vereador_id}>
                            <td>
                              <div className="fw-semibold">{p.nome_parlamentar}</div>
                              <div className="small texto-suave">{p.partido_sigla || 'Sem partido'}</div>
                            </td>
                            <td>
                              <StatusBadge valor={p.situacao} />
                              {p.motivo ? <div className="small texto-suave">{p.motivo}</div> : null}
                            </td>
                            <td>
                              {voto ? <span className={`fw-bold text-${voto === 'sim' ? 'success' : voto === 'nao' ? 'danger' : 'warning'}`}>{rotulo('voto', voto)}</span> : <span className="texto-suave">{p.votou_em ? 'Registrado (sigiloso)' : '—'}</span>}
                            </td>
                            <td className="small texto-suave">
                              {p.votou_em ? formatarDataHora(p.votou_em) : '—'}
                              {podeAlterar && p.situacao === 'apto' && !p.votou_em ? (
                                <div><button type="button" className="btn btn-link btn-sm p-0" onClick={() => { setImpedirMotivo(''); setModalImpedir({ votacaoId: detalhe.id, participante: p, impedido: true }); }}>Impedir</button></div>
                              ) : null}
                              {podeAlterar && p.situacao === 'impedido' ? (
                                <div><button type="button" className="btn btn-link btn-sm p-0" onClick={() => { setImpedirMotivo(''); setModalImpedir({ votacaoId: detalhe.id, participante: p, impedido: false }); }}>Liberar</button></div>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {detalhe.secreta && (detalhe.votos || []).length > 0 ? (
                  <div className="small texto-suave mt-1">Votos sigilosos não são associados nominalmente nesta exibição.</div>
                ) : null}
              </div>
              <div className="col-lg-5">
                <div className="fw-bold small text-uppercase texto-suave mb-2">Regras</div>
                <div className="small border rounded-3 p-2 mb-3">
                  <div><strong>Maioria:</strong> {rotulo('maioria', detalhe.regras?.tipo_maioria)}</div>
                  <div><strong>Base:</strong> {rotulo('baseCalculo', detalhe.regras?.base_calculo)}</div>
                  <div><strong>Desempate:</strong> {rotulo('desempate', detalhe.regras?.desempate)}</div>
                  <div><strong>Abstenção:</strong> {detalhe.regras?.permitir_abstencao ? 'permitida' : 'não permitida'}</div>
                  {detalhe.regras?.fracao_numerador ? <div><strong>Fração:</strong> {detalhe.regras.fracao_numerador}/{detalhe.regras.fracao_denominador}</div> : null}
                  {detalhe.regras?.votos_minimos ? <div><strong>Votos mínimos:</strong> {detalhe.regras.votos_minimos}</div> : null}
                </div>
                <div className="fw-bold small text-uppercase texto-suave mb-2">Linha do tempo</div>
                <ul className="timeline" style={{ maxHeight: 220, overflowY: 'auto' }}>
                  {(detalhe.eventos || []).map((ev) => {
                    const d = ev.dados && typeof ev.dados === 'object' ? ev.dados : {};
                    const nome = d.vereadorId ? (detalhe.participantes || []).find((p) => p.vereador_id === d.vereadorId)?.nome_exibicao : null;
                    let texto = String(ev.tipo || '').replace(/_/g, ' ');
                    if (ev.tipo === 'voto' && nome) texto = `${nome} registrou voto${d.voto ? `: ${rotulo('voto', d.voto)}` : ''}`;
                    else if (ev.tipo === 'voto') texto = 'Voto registrado';
                    else if (ev.tipo === 'voto_registrado') texto = 'Voto secreto registrado';
                    else if (ev.tipo === 'impedimento_registrado') texto = nome ? `Impedimento registrado: ${nome}` : 'Impedimento registrado';
                    else if (ev.tipo === 'impedimento_liberado') texto = nome ? `Impedimento liberado: ${nome}` : 'Impedimento liberado';
                    else if (ev.tipo === 'aberta') texto = 'Votação aberta';
                    else if (ev.tipo === 'encerrada') texto = d.motivo === 'tempo_esgotado' ? 'Votação encerrada automaticamente (tempo esgotado)' : 'Votação encerrada e apurada';
                    else if (ev.tipo === 'cancelada') texto = 'Votação cancelada';
                    else if (ev.tipo === 'preparada') texto = 'Votação preparada';
                    else if (ev.tipo === 'desempate') texto = nome ? `Voto de desempate registrado: ${nome}` : 'Voto de desempate registrado';
                    return (
                      <li key={ev.id}>
                        <strong>{texto}</strong>
                        {nome && !['voto', 'impedimento_registrado', 'impedimento_liberado', 'desempate'].includes(ev.tipo) ? <span className="texto-suave"> — {nome}</span> : null}
                        <span className="quando">{formatarDataHora(ev.criado_em)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>

            <div className="d-flex gap-2 flex-wrap justify-content-end mt-3">
              {podeAbrir && detalhe.status === 'preparada' ? (
                <button type="button" className="btn btn-sigep" disabled={ocupado || !podeAbrirNaEtapa}
                  title={podeAbrirNaEtapa ? 'Abrir votação' : 'A votação só pode ser aberta na etapa Ordem do Dia.'}
                  onClick={() => abrirVotacao(detalhe)}><i className="bi bi-play-fill me-1" /> Abrir votação</button>
              ) : null}
              {podeEncerrar && detalhe.status === 'aberta' ? (
                <button type="button" className="btn btn-dourado" onClick={() => { setEncerrarForm({ resultadoManual: '', motivo: '' }); setModalEncerrar(detalhe); }}><i className="bi bi-stop-fill me-1" /> Encerrar votação</button>
              ) : null}
              {podeDesempatar && detalhe.status === 'encerrada' && detalhe.resultado?.resultado === 'empate' && detalhe.regras?.desempate === 'presidente' && !detalhe.resultado?.desempate_voto ? (
                <button type="button" className="btn btn-dourado" onClick={() => { setDesempateVoto('sim'); setModalDesempate(detalhe); }}><i className="bi bi-shuffle me-1" /> Registrar desempate</button>
              ) : null}
            </div>
          </div>
        ) : null}
      </ModalBase>

      {/* Encerrar */}
      <ModalBase
        aberto={Boolean(modalEncerrar)}
        titulo="Encerrar votação"
        aoFechar={() => setModalEncerrar(null)}
        tamanho="md"
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalEncerrar(null)} disabled={ocupado}>Voltar</button>
            <button type="submit" form="form-encerrar-votacao" className="btn btn-dourado" disabled={ocupado}>{ocupado ? 'Encerrando...' : 'Encerrar e apurar'}</button>
          </>
        )}
      >
        <Feedback erro={erro} aoFecharErro={() => setErro('')} />
        <form id="form-encerrar-votacao" onSubmit={confirmarEncerrar}>
          <p className="small">Votação: <strong>{modalEncerrar?.titulo}</strong></p>
          {modalEncerrar?.modalidade === 'simbolica' ? (
            <Campo rotulo="Resultado declarado pela presidência" obrigatorio dica="Em votação simbólica o resultado é declarado manualmente.">
              <SelectIcone
                valor={encerrarForm.resultadoManual}
                aoMudar={(v) => setEncerrarForm((f) => ({ ...f, resultadoManual: v }))}
                placeholder="Selecione..."
                opcoes={[{ valor: 'aprovada', rotulo: 'Aprovada' }, { valor: 'rejeitada', rotulo: 'Rejeitada' }]}
              />
            </Campo>
          ) : (
            <p className="small texto-suave">Ao encerrar, o sistema apura os votos registrados, calcula o resultado conforme as regras e gera o hash de integridade.</p>
          )}
          <Campo rotulo="Motivo / observação (opcional)">
            <input className="form-control" value={encerrarForm.motivo} onChange={(e) => setEncerrarForm((f) => ({ ...f, motivo: e.target.value }))} placeholder="Ex.: término do tempo regimental" />
          </Campo>
        </form>
      </ModalBase>

      {/* Cancelar */}
      <ModalBase
        aberto={Boolean(modalCancelar)}
        titulo="Cancelar votação"
        aoFechar={() => setModalCancelar(null)}
        tamanho="md"
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalCancelar(null)} disabled={ocupado}>Voltar</button>
            <button type="submit" form="form-cancelar-votacao" className="btn btn-danger" disabled={ocupado}>{ocupado ? 'Cancelando...' : 'Cancelar votação'}</button>
          </>
        )}
      >
        <Feedback erro={erro} aoFecharErro={() => setErro('')} />
        <form id="form-cancelar-votacao" onSubmit={confirmarCancelar}>
          <p className="small">Votação: <strong>{modalCancelar?.titulo}</strong></p>
          <p className="small texto-suave">Votações que já possuem votos registrados não podem ser canceladas.</p>
          <Campo rotulo="Motivo do cancelamento" obrigatorio>
            <textarea className="form-control" rows="3" value={cancelarMotivo} onChange={(e) => setCancelarMotivo(e.target.value)} />
          </Campo>
        </form>
      </ModalBase>

      {/* Desempate */}
      <ModalBase
        aberto={Boolean(modalDesempate)}
        titulo="Voto de desempate — Presidente"
        aoFechar={() => setModalDesempate(null)}
        tamanho="md"
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalDesempate(null)} disabled={ocupado}>Voltar</button>
            <button type="submit" form="form-desempate" className="btn btn-dourado" disabled={ocupado}>{ocupado ? 'Registrando...' : 'Registrar desempate'}</button>
          </>
        )}
      >
        <Feedback erro={erro} aoFecharErro={() => setErro('')} />
        <form id="form-desempate" onSubmit={confirmarDesempate}>
          <p className="small">Votação: <strong>{modalDesempate?.titulo}</strong></p>
          <p className="small texto-suave">O voto do Presidente desempata a votação; o hash do resultado original é preservado.</p>
          <Campo rotulo="Voto do Presidente" obrigatorio>
            <SelectIcone valor={desempateVoto} aoMudar={setDesempateVoto} opcoes={[{ valor: 'sim', rotulo: 'SIM — aprovar a matéria' }, { valor: 'nao', rotulo: 'NÃO — rejeitar a matéria' }]} />
          </Campo>
        </form>
      </ModalBase>

      {/* Impedimento */}
      <ModalBase
        aberto={Boolean(modalImpedir)}
        titulo={modalImpedir?.impedido ? 'Registrar impedimento' : 'Liberar impedimento'}
        aoFechar={() => setModalImpedir(null)}
        tamanho="md"
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalImpedir(null)} disabled={ocupado}>Voltar</button>
            <button type="submit" form="form-impedimento" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Salvando...' : modalImpedir?.impedido ? 'Registrar impedimento' : 'Liberar parlamentar'}</button>
          </>
        )}
      >
        <Feedback erro={erro} aoFecharErro={() => setErro('')} />
        <form id="form-impedimento" onSubmit={confirmarImpedimento}>
          <p className="small mb-2">Parlamentar: <strong>{modalImpedir?.participante?.nome_parlamentar}</strong></p>
          {modalImpedir?.impedido ? (
            <Campo rotulo="Motivo do impedimento" obrigatorio dica="Ex.: conflito de interesse, impedimento legal ou parentesco.">
              <textarea className="form-control" rows="3" value={impedirMotivo} onChange={(e) => setImpedirMotivo(e.target.value)} />
            </Campo>
          ) : (
            <p className="small texto-suave">O parlamentar voltará a constar como apto (ou ausente, conforme a presença atual na sessão).</p>
          )}
        </form>
      </ModalBase>
    </div>
  );
}
