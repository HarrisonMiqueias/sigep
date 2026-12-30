import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useSessaoSocket } from '../../contexts/SocketContext.jsx';
import {
  formatarData, formatarDataHora, formatarHoraCurta, formatarMs, formatarSegundos, iniciais, rotulo,
} from '../../utils/format.js';
import { AvatarComFallback, Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';
import GestaoVotacoes from '../../components/GestaoVotacoes.jsx';
import GestaoDiscursos from '../../components/GestaoDiscursos.jsx';

const TELAS = ['auto', 'sessao', 'pauta', 'quorum', 'votacao', 'resultado', 'discurso'];
const ETAPAS_PAUTA = [
  { valor: 'ordem_do_dia', rotulo: 'Ordem do dia' },
  { valor: 'expediente', rotulo: 'Expediente' },
];
const STATUS_MATERIA_ENCERRADA = ['aprovada', 'rejeitada', 'arquivada', 'retirada'];
const DICAS_ETAPA = {
  abertura: 'Avança automaticamente para Ordem do Dia quando todos os parlamentares registrarem presença ou justificativa de ausência.',
  ordem_do_dia: 'Preparação e votação liberadas. Avança automaticamente para Encerramento quando todas as votações forem concluídas.',
  encerramento: 'Discursos e apartes habilitados. O encerramento da sessão é liberado após concluir discursos e apartes.',
};

const ACOES_PRESENCA = {
  registrar: { rotulo: 'Registrar presença', icone: 'bi-check2-circle', classe: 'btn-sigep', dica: 'Registro excepcional de presença pelo operador. Exige justificativa.' },
  justificar: { rotulo: 'Justificar ausência', icone: 'bi-file-earmark-medical', classe: 'btn-outline-warning', dica: 'Registra ausência justificada. Exige justificativa.' },
  saida: { rotulo: 'Saída temporária', icone: 'bi-box-arrow-right', classe: 'btn-outline-secondary', dica: 'Registra saída temporária do parlamentar. Exige justificativa.' },
  retorno: { rotulo: 'Retornar à sessão', icone: 'bi-box-arrow-in-left', classe: 'btn-outline-success', dica: 'Registra o retorno do parlamentar à sessão. Exige justificativa.' },
  corrigir_ausente: { rotulo: 'Tornar ausente', icone: 'bi-person-dash', classe: 'btn-outline-danger', dica: 'Corrige a presença para ausente. Não permitido se o parlamentar já votou nesta sessão.' },
};

function fmtMinQuorum(q) {
  if (!q) return '—';
  const m = q.minimo ?? q.minimoVotos ?? q;
  return m ?? '—';
}

export default function OperacaoSessao() {
  const { id: sessaoId } = useParams();
  const navigate = useNavigate();
  const { temPermissao } = useAuth();
  const [estado, setEstado] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [tick, setTick] = useState(0);
  const [agora, setAgora] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const buscaRef = useRef(false);
  const debounceRef = useRef(null);

  // modais
  const [modalAcao, setModalAcao] = useState(null); // { tipo: 'suspender'|'cancelar'|'ata'|'ocorrencia', ... }
  const [formAcao, setFormAcao] = useState({ motivo: '', ata: '', tipo: 'informacao', descricao: '', visivelPublico: false });
  const [modalPresenca, setModalPresenca] = useState(null); // { vereador, acao }
  const [justificativa, setJustificativa] = useState('');

  // pauta
  const [materias, setMaterias] = useState([]);
  const [itemPauta, setItemPauta] = useState({ materiaId: '', etapa: 'ordem_do_dia', observacao: '' });
  const [tela, setTela] = useState('auto');
  const [aba, setAba] = useState('auto');

  const podeOperar = temPermissao('sessoes.operar');
  const podeIniciar = temPermissao('sessoes.iniciar');
  const podeSuspender = temPermissao('sessoes.suspender');
  const podeRetomar = temPermissao('sessoes.retomar');
  const podeEncerrar = temPermissao('sessoes.encerrar');
  const podeCancelar = temPermissao('sessoes.cancelar');
  const podePresenca = temPermissao('presenca.gerenciar');
  const podePauta = temPermissao('pauta.editar');
  const podePublicar = temPermissao('pauta.publicar');
  const podeEditar = temPermissao('sessoes.editar');
  const podeVerTelao = temPermissao('painel.ver', 'sessoes.ver');

  const carregar = useCallback(async (silencioso = false) => {
    if (!sessaoId || buscaRef.current) return;
    buscaRef.current = true;
    if (!silencioso) setCarregando(true);
    try {
      const { data } = await api.get(`/sessoes/${sessaoId}/estado`);
      setEstado(data);
      setTela(data.sessao?.tela_telao || 'auto');
      const srv = Date.parse(data.servidorEm || '') || Date.now();
      setOffset(srv - Date.now());
      setAgora(Date.now());
      setErro('');
    } catch (e) {
      if (!silencioso || !estado) setErro(mensagemErro(e, 'Não foi possível carregar a sessão.'));
    } finally {
      buscaRef.current = false;
      setCarregando(false);
    }
  }, [sessaoId, estado]);

  useEffect(() => {
    setEstado(null);
    setCarregando(true);
    carregar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessaoId]);

  useEffect(() => {
    if (!podePauta) return;
    api.get('/materias', { params: { limite: 100 } })
      .then(({ data }) => setMaterias(data.itens || []))
      .catch(() => setMaterias([]));
  }, [podePauta]);

  const agendar = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { carregar(true); setTick((t) => t + 1); }, 220);
  }, [carregar]);

  const sessaoSocketId = estado?.sessao?.id || null;
  useSessaoSocket({
    sessaoId: sessaoSocketId,
    publico: false,
    ativo: Boolean(sessaoSocketId),
    aoEvento: (nome) => { if (nome !== 'servidor:ola') agendar(); },
    aoConectar: agendar,
  });

  useEffect(() => {
    const t = setInterval(() => carregar(true), 12000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!sucesso) return undefined;
    const t = setTimeout(() => setSucesso(''), 6000);
    return () => clearTimeout(t);
  }, [sucesso]);

  const executar = async (fn, msg, { recarregar = true } = {}) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      const r = await fn();
      if (msg) setSucesso(msg);
      if (recarregar) await carregar(true);
      setTick((t) => t + 1);
      return r;
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível concluir a ação.'));
      await carregar(true);
      return null;
    } finally {
      setOcupado(false);
    }
  };

  const s = estado?.sessao || null;
  const quorum = estado?.quorum || null;
  const presencas = estado?.presencas || [];
  const etapas = estado?.etapas || [];
  const pauta = estado?.pauta || null;
  const ocorrencias = estado?.ocorrencias || [];

  const acaoSessao = async (acao, corpo = {}, msg) => {
    const r = await executar(() => api.post(`/sessoes/${sessaoId}/${acao}`, corpo), msg);
    return r;
  };

  const abrirModalAcao = (tipo) => {
    setErro('');
    setFormAcao({
      motivo: '',
      observacao: '',
      ata: s?.ata || '',
      tipo: 'informacao',
      descricao: '',
      visivelPublico: false,
    });
    setModalAcao({ tipo });
  };

  const confirmarModalAcao = async (e) => {
    e.preventDefault();
    if (!modalAcao) return;
    let r = null;
    if (modalAcao.tipo === 'suspender') {
      r = await acaoSessao('suspender', { motivo: formAcao.motivo.trim() || null }, 'Sessão suspensa.');
    } else if (modalAcao.tipo === 'cancelar') {
      if (formAcao.motivo.trim().length < 5) { setErro('Informe o motivo do cancelamento (mínimo 5 caracteres).'); return; }
      r = await executar(() => api.post(`/sessoes/${sessaoId}/cancelar`, { motivo: formAcao.motivo.trim() }), 'Sessão cancelada.');
    } else if (modalAcao.tipo === 'encerrar') {
      r = await executar(() => api.post(`/sessoes/${sessaoId}/encerrar`, { observacao: (formAcao.observacao || '').trim() || null }), 'Sessão encerrada.');
    } else if (modalAcao.tipo === 'enviar_ata') {
      r = await executar(() => api.put(`/sessoes/${sessaoId}/ata`, { ata: formAcao.ata }), 'Ata salva.');
    } else if (modalAcao.tipo === 'ocorrencia') {
      if (formAcao.descricao.trim().length < 3) { setErro('Descreva a ocorrência (mínimo 3 caracteres).'); return; }
      r = await executar(() => api.post(`/sessoes/${sessaoId}/ocorrencias`, {
        tipo: formAcao.tipo, descricao: formAcao.descricao.trim(), visivelPublico: formAcao.visivelPublico,
      }), 'Ocorrência registrada.');
    }
    if (r !== null) setModalAcao(null);
  };

  const confirmarPresenca = async (e) => {
    e.preventDefault();
    if (!modalPresenca) return;
    if (justificativa.trim().length < 5) { setJustificativa('Informe a justificativa (mínimo 5 caracteres).'); return; }
    const r = await executar(
      () => api.post(`/sessoes/${sessaoId}/presenca`, {
        vereadorId: modalPresenca.vereador.vereador_id,
        acao: modalPresenca.acao,
        justificativa: justificativa.trim(),
      }),
      `Presença atualizada: ${ACOES_PRESENCA[modalPresenca.acao]?.rotulo}.`,
    );
    if (r !== null) { setModalPresenca(null); setJustificativa(''); }
  };

  const alterarTela = async (nova) => {
    setTela(nova);
    const r = await executar(() => api.put(`/sessoes/${sessaoId}/tela`, { tela: nova }), `Tela do telão: ${rotulo('telaTelao', nova)}.`);
    if (r === null) setTela(s?.tela_telao || 'auto');
  };

  const adicionarItemPauta = async (e) => {
    e.preventDefault();
    if (!itemPauta.materiaId) { setErro('Selecione a matéria para incluir na pauta.'); return; }
    const r = await executar(() => api.post(`/pautas/${sessaoId}/itens`, {
      materiaId: itemPauta.materiaId,
      etapa: itemPauta.etapa,
      observacao: itemPauta.observacao.trim() || undefined,
    }), 'Matéria incluída na pauta.');
    if (r !== null) setItemPauta({ materiaId: '', etapa: 'ordem_do_dia', observacao: '' });
  };

  const removerItemPauta = async (item) => {
    if (!window.confirm(`Remover ${item.tipo_sigla} ${item.numero}/${item.ano} da pauta?`)) return;
    await executar(() => api.delete(`/pautas/${sessaoId}/itens/${item.id}`), 'Item removido da pauta.');
  };

  const moverItem = async (index, direcao) => {
    const itens = pauta?.itens || [];
    const alvo = index + direcao;
    if (alvo < 0 || alvo >= itens.length) return;
    const ids = itens.map((i) => i.id);
    [ids[index], ids[alvo]] = [ids[alvo], ids[index]];
    await executar(() => api.put(`/pautas/${sessaoId}/reordenar`, { ids }), 'Ordem da pauta atualizada.');
  };

  const publicarPauta = async () => {
    if (!window.confirm('Publicar a pauta? Após publicada, os itens ficarão visíveis no telão e no portal.')) return;
    await executar(() => api.post(`/pautas/${sessaoId}/publicar`, {}), 'Pauta publicada.');
  };

  const tempoDecorrido = useMemo(() => {
    if (!s?.inicio_em) return null;
    const fim = s.encerramento_em ? Date.parse(s.encerramento_em) : (agora + offset);
    return Math.max(0, fim - Date.parse(s.inicio_em));
  }, [s?.inicio_em, s?.encerramento_em, agora, offset]);

  if (carregando && !estado) return <Carregando texto="Carregando sessão..." />;

  if (!estado) {
    return (
      <div className="sigep-card">
        <div className="sigep-card-body">
          <Vazio icone="bi-calendar-x" titulo="Sessão não encontrada">
            {erro || 'Verifique o endereço ou volte para a lista de sessões.'}
            <div className="mt-3"><Link to="/admin/sessoes" className="btn btn-sigep btn-sm">Voltar às sessões</Link></div>
          </Vazio>
        </div>
      </div>
    );
  }

  const emAndamento = s.situacao === 'em_andamento';
  const suspensa = s.situacao === 'suspensa';
  const agendada = ['agendada', 'em_preparacao'].includes(s.situacao);
  const encerrada = ['encerrada', 'cancelada'].includes(s.situacao);
  const ativa = emAndamento || suspensa;
  const etapaAtual = etapas.find((e) => e.chave === s.etapa_atual_chave);
  const etapaAtualPapel = estado.etapaAtualPapel;
  const materiasNaPauta = new Set((pauta?.itens || []).map((i) => i.materia_id));
  const materiasDisponiveis = materias.filter(
    (m) => !STATUS_MATERIA_ENCERRADA.includes(m.situacao) && !materiasNaPauta.has(m.id),
  );
  const motivosEncerramento = [];
  if (etapaAtualPapel !== 'encerramento') motivosEncerramento.push('Conclua as votações para chegar à etapa de Encerramento.');
  if (estado.votacoesPendentes > 0) motivosEncerramento.push('Há votações preparadas ou abertas.');
  if (estado.pendenciasDiscursos) motivosEncerramento.push('Há discursos, apartes ou inscrições pendentes.');
  const presentes = quorum?.presentes ?? 0;
  const abaPadrao = agendada ? 'pauta'
    : etapaAtualPapel === 'ordem_do_dia' ? 'votacoes'
    : etapaAtualPapel === 'encerramento' ? 'discursos'
    : 'presenca';
  const abaAtiva = aba === 'auto' ? abaPadrao : aba;
  const abas = [
    { id: 'pauta', icone: 'bi-list-ol', rotulo: 'Pauta e registros', detalhe: String((pauta?.itens || []).length) },
    { id: 'presenca', icone: 'bi-people', rotulo: 'Presença', detalhe: `${presentes}/${quorum?.totalMembros ?? 0}` },
    { id: 'votacoes', icone: 'bi-check2-square', rotulo: 'Votações', detalhe: String((estado.votacoes || []).length) },
    { id: 'discursos', icone: 'bi-mic', rotulo: 'Discursos', detalhe: etapaAtualPapel === 'encerramento' ? 'liberado' : 'aguardando' },
  ];

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Operação da sessão</h1>
          <p>Etapas, quórum, pauta, votações e discursos.</p>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Link to="/admin/sessoes" className="btn btn-sm btn-outline-secondary">
            <i className="bi bi-arrow-left me-1" /> Sessões
          </Link>
          {podeVerTelao ? (
            <a href={`/painel-plenario/${s.id}`} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-sigep">
              <i className="bi bi-tv me-1" /> Abrir telão
            </a>
          ) : null}
          <Link to={`/portal/sessoes/${s.id}`} target="_blank" className="btn btn-sm btn-outline-secondary">
            <i className="bi bi-globe2 me-1" /> Portal público
          </Link>
        </div>
      </div>

      <div className="sigep-card mb-3" style={{ background: 'linear-gradient(160deg, #1a4f8a 0%, #24609a 55%, #1a4f8a 100%)', color: '#fff', border: 'none' }}>
        <div className="sigep-card-body">
          <div className="d-flex justify-content-between align-items-start gap-3 flex-wrap">
            <div style={{ minWidth: 0 }}>
              <div className="small text-uppercase fw-bold" style={{ letterSpacing: '.05em', color: 'rgba(255,255,255,.72)' }}>
                {s.tipo_nome} · {s.numero}/{s.ano}
              </div>
              <h2 className="h4 fw-bold mb-1 mt-1" style={{ color: '#fff' }}>{s.titulo}</h2>
              <div className="small" style={{ color: 'rgba(255,255,255,.82)' }}>
                {s.local || 'Plenário'} · {formatarData(s.data)}{s.horario_previsto ? ` ${formatarHoraCurta(s.horario_previsto)}` : ''}
                {s.presidente_nome ? <><span className="mx-2">·</span>Presidente: <strong style={{ color: '#fff' }}>{s.presidente_nome}</strong></> : null}
              </div>
              {s.inicio_em ? (
                <div className="small mt-1" style={{ color: 'rgba(255,255,255,.72)' }}>
                  Iniciada em {formatarDataHora(s.inicio_em)}
                  {tempoDecorrido !== null ? ` · duração ${formatarMs(tempoDecorrido)}` : ''}
                  {s.encerramento_em ? ` · encerrada em ${formatarDataHora(s.encerramento_em)}` : ''}
                </div>
              ) : null}
              {s.situacao === 'suspensa' ? (
                <div className="alert alert-warning py-2 small mt-2 mb-0">
                  <i className="bi bi-pause-circle me-1" /><strong>Sessão suspensa</strong>
                  {s.suspensao_motivo ? ` — ${s.suspensao_motivo}` : ''}
                </div>
              ) : null}
              {s.situacao === 'cancelada' ? (
                <div className="alert alert-danger py-2 small mt-2 mb-0">
                  <i className="bi bi-x-circle me-1" /><strong>Sessão cancelada</strong>
                  {s.cancelamento_motivo ? ` — ${s.cancelamento_motivo}` : ''}
                </div>
              ) : null}
            </div>

            <div className="d-flex flex-column align-items-end gap-2" style={{ minWidth: 260 }}>
              <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
              <div className="d-flex gap-2 flex-wrap justify-content-end">
                {agendada && podeIniciar ? (
                  <button type="button" className="btn btn-light btn-sm" disabled={ocupado || !estado.pautaPublicada}
                    title={estado.pautaPublicada ? 'Iniciar sessão' : 'Inclua ao menos uma matéria na pauta e publique-a para iniciar.'}
                    onClick={() => { if (window.confirm('Iniciar a sessão? O registro de presenças será liberado nos tablets e o telão será ativado.')) acaoSessao('iniciar', {}, 'Sessão iniciada.'); }}>
                    <i className="bi bi-play-fill me-1" /> Iniciar
                  </button>
                ) : null}
                {emAndamento && podeSuspender ? (
                  <button type="button" className="btn btn-warning btn-sm" disabled={ocupado} onClick={() => abrirModalAcao('suspender')}>
                    <i className="bi bi-pause-fill me-1" /> Suspender
                  </button>
                ) : null}
                {suspensa && podeRetomar ? (
                  <button type="button" className="btn btn-light btn-sm" disabled={ocupado}
                    onClick={() => { if (window.confirm('Retomar a sessão?')) acaoSessao('retomar', {}, 'Sessão retomada.'); }}>
                    <i className="bi bi-play-circle me-1" /> Retomar
                  </button>
                ) : null}
                {ativa && podeEncerrar ? (
                  <button type="button" className="btn btn-outline-light btn-sm" disabled={ocupado || !estado.podeEncerrarSessao}
                    title={estado.podeEncerrarSessao ? 'Encerrar sessão' : 'Disponível na etapa de Encerramento, após concluir votações, discursos e apartes.'}
                    onClick={() => abrirModalAcao('encerrar')}>
                    <i className="bi bi-stop-fill me-1" /> Encerrar
                  </button>
                ) : null}
                {!encerrada && podeCancelar ? (
                  <button type="button" className="btn btn-outline-light btn-sm" disabled={ocupado} onClick={() => abrirModalAcao('cancelar')}>
                    <i className="bi bi-x-circle me-1" /> Cancelar
                  </button>
                ) : null}
              </div>
              {(agendada && podeEditar) || ((ativa || s.situacao === 'encerrada') && podeEditar) ? (
                <div className="d-flex gap-2 flex-wrap justify-content-end">
                  {agendada && podeEditar ? (
                    <Link to="/admin/sessoes" className="btn btn-outline-light btn-sm"><i className="bi bi-pencil me-1" /> Editar dados</Link>
                  ) : null}
                  {(ativa || s.situacao === 'encerrada') && podeEditar ? (
                    <button type="button" className="btn btn-outline-light btn-sm" disabled={ocupado} onClick={() => abrirModalAcao('enviar_ata')}>
                      <i className="bi bi-journal-text me-1" /> Ata da sessão
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body py-3">
          <div className="d-flex flex-wrap gap-3 align-items-center justify-content-between">
            <div>
              <div className="small texto-suave text-uppercase fw-bold">Próxima ação do operador</div>
              <div className="fw-semibold mt-1">
                {agendada && !estado.pautaPublicada ? 'Inclua matérias na pauta e publique a pauta para iniciar a sessão.'
                  : agendada ? 'Confira a pauta e clique em “Iniciar”.'
                  : etapaAtualPapel === 'abertura' ? `Registre presença/justificativa dos parlamentares (${estado.presencasPendentes || 0} pendente(s)).`
                  : etapaAtualPapel === 'ordem_do_dia' ? 'Prepare e realize as votações das matérias.'
                  : etapaAtualPapel === 'encerramento' ? 'Conduza discursos/apartes e encerre a sessão quando concluir.'
                  : encerrada ? 'Sessão encerrada. Revise ata e registros.'
                  : 'Acompanhe a operação da sessão.'}
              </div>
            </div>
            <div className="d-flex gap-2 flex-wrap">
              <span className="etiqueta etiqueta-neutra">Etapa: {etapaAtual?.nome || '—'}</span>
              <span className="etiqueta etiqueta-neutra">Presentes: {presentes}/{quorum?.totalMembros ?? 0}</span>
              <span className="etiqueta etiqueta-neutra">Votações pendentes: {estado.votacoesPendentes || 0}</span>
            </div>
          </div>
        </div>
      </div>

          <details className="sigep-card mb-3" style={{ background: 'linear-gradient(160deg, #1a4f8a 0%, #24609a 55%, #1a4f8a 100%)', color: '#fff', border: 'none' }}>
            <summary className="sigep-card-header" style={{ borderBottomColor: 'rgba(255,255,255,.15)', cursor: 'pointer', listStyle: 'none' }}>
              <h5 style={{ color: '#fff', margin: 0 }}><i className="bi bi-tv me-2" />Telão do plenário <span className="small fw-normal" style={{ color: 'rgba(255,255,255,.75)' }}>(clique para configurar)</span></h5>
            </summary>
            <div className="sigep-card-body">
              <div className="rounded-3 p-3 mb-3" style={{ background: 'rgba(255,255,255,.08)', color: '#fff', minHeight: 110, border: '1px solid rgba(255,255,255,.12)' }}>
                <div className="small text-uppercase" style={{ color: 'rgba(255,255,255,.72)', letterSpacing: '.06em' }}>
                  {s.tipo_nome} · {etapaAtual?.nome || 'Sessão'}
                </div>
                <div className="fw-bold mt-2" style={{ fontSize: '1.05rem', lineHeight: 1.35 }}>
                  {s.titulo || 'Sessão em operação'}
                </div>
                <div className="mt-3">
                  <span className="etiqueta etiqueta-neutra">{tela === 'auto' ? 'Tela automática' : rotulo('telaTelao', tela)}</span>
                </div>
              </div>
              <div className="mb-3">
                <label className="form-label small fw-semibold mb-1" style={{ color: '#fff' }}>Tela exibida no telão</label>
                <SelectIcone
                  valor={tela}
                  aoMudar={alterarTela}
                  opcoes={TELAS.map((t) => ({ valor: t, rotulo: rotulo('telaTelao', t) }))}
                />
                <div className="form-text" style={{ color: 'rgba(255,255,255,.72)' }}>“Automática” segue a regra do sistema: votação aberta &gt; resultado recente &gt; discurso &gt; pauta/etapa.</div>
              </div>
              <div className="d-grid gap-2">
                <a href={`/painel-plenario/${s.id}`} target="_blank" rel="noreferrer" className="btn btn-light">
                  <i className="bi bi-tv me-1" /> Abrir telão
                </a>
              </div>
            </div>
          </details>

      <div className="sigep-card mb-3">
        <div className="sigep-card-body py-2">
          <div className="d-flex flex-wrap gap-2">
            {abas.map((item) => {
              const ativaAba = abaAtiva === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`btn btn-sm ${ativaAba ? 'btn-sigep' : 'btn-outline-secondary'}`}
                  onClick={() => setAba(item.id)}
                >
                  <i className={`bi ${item.icone} me-1`} />
                  {item.rotulo}
                  <span className={`badge ms-2 ${ativaAba ? 'text-bg-light' : 'text-bg-secondary'}`}>{item.detalhe}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {abaAtiva === 'presenca' ? (
      <div className="row g-3 mb-3">
        <div className="col-lg-5">
          {etapas.length ? (
            <div className="sigep-card mb-3">
              <div className="sigep-card-header"><h5>Etapas automáticas da sessão</h5></div>
              <div className="sigep-card-body">
                <div className="list-group list-group-flush">
                  {etapas.map((e) => {
                    const atual = e.chave === s.etapa_atual_chave;
                    const concluida = e.status === 'concluida';
                    return (
                      <div
                        key={e.id}
                        className="list-group-item d-flex justify-content-between align-items-center gap-2 px-0"
                        style={{ background: atual ? '#eef4fb' : undefined, borderLeft: atual ? '3px solid #1a4f8a' : '3px solid transparent', paddingLeft: 12 }}
                      >
                        <span className={atual ? 'fw-semibold' : ''}>
                          {concluida ? <i className="bi bi-check2-circle text-success me-2" /> : atual ? <i className="bi bi-record-circle text-primary me-2" /> : <i className="bi bi-circle me-2 texto-suave" />}
                          {e.nome}
                        </span>
                        {atual ? <span className="etiqueta etiqueta-info">atual</span> : concluida ? <span className="small texto-suave">concluída</span> : null}
                      </div>
                    );
                  })}
                </div>
                {emAndamento && DICAS_ETAPA[etapaAtualPapel] ? (
                  <div className="alert alert-info py-2 small mt-3 mb-0">
                    <i className="bi bi-magic me-1" />
                    {DICAS_ETAPA[etapaAtualPapel]}
                  </div>
                ) : null}
                {agendada && !estado.pautaPublicada ? (
                  <div className="alert alert-warning py-2 small mt-3 mb-0">
                    <i className="bi bi-exclamation-triangle me-1" />
                    Para iniciar a sessão, inclua ao menos uma matéria na pauta e publique-a.
                  </div>
                ) : null}
                {ativa && podeEncerrar && !estado.podeEncerrarSessao && motivosEncerramento.length ? (
                  <div className="small texto-suave mt-3">
                    <i className="bi bi-info-circle me-1" />
                    Encerramento bloqueado: {motivosEncerramento.join(' ')}
                  </div>
                ) : null}
                {!emAndamento && !encerrada ? <div className="small texto-suave mt-2">As etapas avançam automaticamente conforme a sessão é operada.</div> : null}
              </div>
            </div>
          ) : (
            <div className="sigep-card mb-3"><div className="sigep-card-body"><Vazio icone="bi-list-check" titulo="Nenhuma etapa configurada" /></div></div>
          )}

        </div>

        <div className="col-lg-7">
          <div className="sigep-card h-100">
            <div className="sigep-card-header d-flex justify-content-between align-items-center gap-2 flex-wrap">
              <h5>Quórum e presença</h5>
              <span className="small texto-suave">
                Quórum de abertura: {quorum?.quorumAbertura?.minimo ?? '—'} · Deliberação: {quorum?.quorumDeliberacao?.minimo ?? '—'}
              </span>
            </div>
            <div className="sigep-card-body">
              <div className="row g-2 mb-3">
                <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-rotulo">Presentes</div><div className="kpi-valor">{presentes}</div></div></div>
                <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-rotulo">Ausentes</div><div className="kpi-valor">{quorum?.ausentes ?? 0}</div></div></div>
                <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-rotulo">Justificados</div><div className="kpi-valor">{quorum?.justificados ?? 0}</div></div></div>
                <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-rotulo">Quórum deliberação</div><div className="kpi-valor">{fmtMinQuorum(quorum?.quorumDeliberacao)}</div></div></div>
              </div>

              <div className="mb-2">
                <div className="d-flex justify-content-between small mb-1">
                  <span className="fw-semibold">Quórum de abertura</span>
                  <span className={quorum?.quorumAbertura?.atingido ? 'text-success fw-semibold' : 'text-danger fw-semibold'}>
                    {presentes} / {fmtMinQuorum(quorum?.quorumAbertura)} — {quorum?.quorumAbertura?.atingido ? 'atingido' : 'não atingido'}
                  </span>
                </div>
                <div className={`quorum-barra ${quorum?.quorumAbertura?.atingido ? '' : 'abaixo'}`}>
                  <span style={{ width: `${Math.min(100, quorum?.totalMembros ? (presentes / quorum.totalMembros) * 100 : 0)}%` }} />
                </div>
              </div>
              <div className="mb-3">
                <div className="d-flex justify-content-between small mb-1">
                  <span className="fw-semibold">Quórum de deliberação</span>
                  <span className={quorum?.quorumDeliberacao?.atingido ? 'text-success fw-semibold' : 'text-danger fw-semibold'}>
                    {presentes} / {fmtMinQuorum(quorum?.quorumDeliberacao)} — {quorum?.quorumDeliberacao?.atingido ? 'atingido' : 'não atingido'}
                  </span>
                </div>
                <div className={`quorum-barra ${quorum?.quorumDeliberacao?.atingido ? '' : 'abaixo'}`}>
                  <span style={{ width: `${Math.min(100, quorum?.totalMembros ? (presentes / quorum.totalMembros) * 100 : 0)}%` }} />
                </div>
              </div>

              {quorum?.saidasTemporarias ? (
                <div className="small texto-suave mb-2"><i className="bi bi-info-circle me-1" />{quorum.saidasTemporarias} parlamentar(es) em saída temporária.</div>
              ) : null}

              {presencas.length === 0 ? (
                <Vazio icone="bi-people" titulo="Nenhum participante registrado" />
              ) : (
                <div className="lista-presenca" style={{ maxHeight: 420, overflowY: 'auto', paddingRight: 4 }}>
                  {presencas.map((p) => {
                    const emSaida = p.em_saida_temporaria;
                    return (
                      <div key={p.id} className="presenca-linha">
                        <AvatarComFallback nome={p.nome_exibicao || p.nome_parlamentar} fotoUrl={p.foto_exibicao || p.foto_url} />
                        <div style={{ minWidth: 0 }}>
                          <div className="fw-semibold small text-truncate">
                            {p.nome_exibicao || p.nome_parlamentar}
                            {p.partido_sigla ? <span className="texto-suave fw-normal"> · {p.partido_sigla}</span> : null}
                          </div>
                          <div className="small texto-suave">
                            {p.status === 'presente' ? (
                              emSaida
                                ? <>Saída temporária desde {formatarHoraCurta(p.saida_em)}</>
                                : <>Presente {p.registrado_em ? `desde ${formatarDataHora(p.registrado_em)}` : ''} · <span className="text-uppercase">{p.origem || 'sistema'}</span></>
                            ) : (
                              <>{rotulo('presencaStatus', p.status)} <span className="text-uppercase">· {p.origem || 'sistema'}</span></>
                            )}
                            {p.justificativa ? <span className="d-block text-truncate" title={p.justificativa}>Justificativa: {p.justificativa}</span> : null}
                          </div>
                        </div>
                        <div className="acoes">
                          <StatusBadge valor={emSaida ? 'ausente_temporario' : p.status} rotulo={emSaida ? 'Em saída temporária' : rotulo('presencaStatus', p.status)} />
                          {podePresenca && ativa ? (
                            <>
                              {p.status !== 'presente' || emSaida ? (
                                <button type="button" className="btn btn-sm btn-outline-success" disabled={ocupado}
                                  title="Registrar presença (excepcional)"
                                  onClick={() => { setJustificativa(''); setModalPresenca({ vereador: p, acao: 'registrar' }); }}>
                                  <i className="bi bi-check2-circle" />
                                </button>
                              ) : null}
                              {p.status === 'presente' && !emSaida ? (
                                <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado}
                                  title="Saída temporária"
                                  onClick={() => { setJustificativa(''); setModalPresenca({ vereador: p, acao: 'saida' }); }}>
                                  <i className="bi bi-box-arrow-right" />
                                </button>
                              ) : null}
                              {emSaida ? (
                                <button type="button" className="btn btn-sm btn-outline-success" disabled={ocupado}
                                  title="Retorno à sessão"
                                  onClick={() => { setJustificativa(''); setModalPresenca({ vereador: p, acao: 'retorno' }); }}>
                                  <i className="bi bi-box-arrow-in-left" />
                                </button>
                              ) : null}
                              {p.status !== 'justificado' ? (
                                <button type="button" className="btn btn-sm btn-outline-warning" disabled={ocupado}
                                  title="Justificar ausência"
                                  onClick={() => { setJustificativa(''); setModalPresenca({ vereador: p, acao: 'justificar' }); }}>
                                  <i className="bi bi-file-earmark-medical" />
                                </button>
                              ) : null}
                              {p.status === 'presente' ? (
                                <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado}
                                  title="Corrigir para ausente"
                                  onClick={() => { setJustificativa(''); setModalPresenca({ vereador: p, acao: 'corrigir_ausente' }); }}>
                                  <i className="bi bi-person-dash" />
                                </button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {!ativa ? <div className="small texto-suave mt-2">O registro de presenças (tablet ou operador) fica disponível após o início da sessão.</div> : null}
              {quorum?.atualizadoEm ? <div className="small texto-suave mt-2">Quórum atualizado em {formatarDataHora(quorum.atualizadoEm)}.</div> : null}
            </div>
          </div>
        </div>
      </div>
      ) : null}

      {abaAtiva === 'votacoes' ? (
      <div className="row g-3 mb-3">
        <div className="col-12">
          <div className="sigep-card">
            <div className="sigep-card-header"><h5>Votações</h5></div>
            <div className="sigep-card-body">
              <GestaoVotacoes sessaoId={sessaoId} atualizacao={tick} aoMudar={() => carregar(true)} embutido />
            </div>
          </div>
        </div>
      </div>
      ) : null}

      {abaAtiva === 'discursos' ? (
      <div className="row g-3 mb-3">
        <div className="col-12">
          <div className="mb-3">
            <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
              <h5 className="mb-0 fw-bold">Discursos e apartes</h5>
            </div>
            <GestaoDiscursos sessaoId={sessaoId} atualizacao={tick} aoMudar={() => carregar(true)} />
          </div>
        </div>
      </div>
      ) : null}

      {abaAtiva === 'pauta' ? (
      <div className="row g-3">
        <div className="col-xl-7">
          <div className="sigep-card mb-3">
            <div className="sigep-card-header d-flex justify-content-between align-items-center gap-2">
              <h5>Pauta da sessão</h5>
              {pauta ? <StatusBadge valor={pauta.status} rotulo={rotulo('pautaStatus', pauta.status)} /> : null}
            </div>
            <div className="sigep-card-body">
              {!pauta || pauta.itens?.length === 0 ? (
                <div className="small texto-suave mb-2">Nenhuma matéria na pauta.</div>
              ) : (
                <ol className="list-unstyled mb-2">
                  {(pauta.itens || []).map((i, idx) => (
                    <li key={i.id} className="border rounded-3 p-2 mb-2">
                      <div className="d-flex justify-content-between gap-2">
                        <div style={{ minWidth: 0 }}>
                          <div className="small fw-bold">{i.ordem}º · {i.tipo_sigla} {i.numero}/{i.ano}</div>
                          <div className="small texto-suave texto-quebra" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{i.ementa}</div>
                          <div className="small texto-suave mt-1">Etapa: {ETAPAS_PAUTA.find((e) => e.valor === i.etapa)?.rotulo || String(i.etapa || '—').replace(/_/g, ' ')}</div>
                        </div>
                        <StatusBadge valor={i.status} rotulo={rotulo('pautaItemStatus', i.status)} />
                      </div>
                      {podePauta && !encerrada ? (
                        <div className="d-flex gap-1 mt-2 justify-content-end">
                          <button type="button" className="btn btn-sm btn-outline-secondary" title="Subir" disabled={ocupado || idx === 0} onClick={() => moverItem(idx, -1)}><i className="bi bi-arrow-up" /></button>
                          <button type="button" className="btn btn-sm btn-outline-secondary" title="Descer" disabled={ocupado || idx === (pauta.itens || []).length - 1} onClick={() => moverItem(idx, 1)}><i className="bi bi-arrow-down" /></button>
                          <button type="button" className="btn btn-sm btn-outline-danger" title="Remover" disabled={ocupado || ['em_votacao', 'votada'].includes(i.status)} onClick={() => removerItemPauta(i)}><i className="bi bi-trash" /></button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}

              {podePauta && !encerrada ? (
                <form onSubmit={adicionarItemPauta} className="border-top pt-2 mt-2">
                  <div className="small fw-semibold mb-1">Incluir matéria</div>
                  <select className="form-select form-select-sm mb-2" value={itemPauta.materiaId}
                    onChange={(e) => setItemPauta((f) => ({ ...f, materiaId: e.target.value }))}>
                    <option value="">{materiasDisponiveis.length ? 'Selecione a matéria...' : 'Nenhuma matéria disponível para incluir'}</option>
                    {materiasDisponiveis.map((m) => (
                      <option key={m.id} value={m.id}>{m.tipo_sigla} {m.numero}/{m.ano} — {m.ementa}</option>
                    ))}
                  </select>
                  <div className="form-text mt-0 mb-2">Somente matérias ainda não aprovadas, rejeitadas, arquivadas ou retiradas e que não estejam na pauta.</div>
                  <select className="form-select form-select-sm mb-2" value={itemPauta.etapa}
                    onChange={(e) => setItemPauta((f) => ({ ...f, etapa: e.target.value }))}>
                    {ETAPAS_PAUTA.map((e) => <option key={e.valor} value={e.valor}>{e.rotulo}</option>)}
                  </select>
                  <input className="form-control form-control-sm mb-2" placeholder="Observação (opcional)" value={itemPauta.observacao}
                    onChange={(e) => setItemPauta((f) => ({ ...f, observacao: e.target.value }))} />
                  <button type="submit" className="btn btn-sm btn-sigep w-100" disabled={ocupado || !materiasDisponiveis.length}>
                    <i className="bi bi-plus-lg me-1" /> Incluir na pauta
                  </button>
                </form>
              ) : null}

              {podePublicar && pauta && pauta.status !== 'publicada' && (pauta.itens || []).length > 0 ? (
                <button type="button" className="btn btn-dourado w-100 mt-2" disabled={ocupado} onClick={publicarPauta}>
                  <i className="bi bi-send-check me-1" /> Publicar pauta
                </button>
              ) : null}
              {pauta?.publicada_em ? (
                <div className="small texto-suave mt-2"><i className="bi bi-check2-circle text-success me-1" />Publicada em {formatarDataHora(pauta.publicada_em)}</div>
              ) : null}
            </div>
          </div>

          <details className="sigep-card mb-3">
            <summary className="sigep-card-header d-flex justify-content-between align-items-center gap-2" style={{ cursor: 'pointer' }}>
              <h5 className="mb-0">Ocorrências e comunicados</h5>
              <span className="small texto-suave">clique para expandir</span>
            </summary>
            <div className="sigep-card-body">
              {podeOperar && !encerrada ? (
                <div className="mb-2">
                  <button type="button" className="btn btn-sm btn-outline-sigep" disabled={ocupado} onClick={() => abrirModalAcao('ocorrencia')}>
                    <i className="bi bi-plus-lg me-1" /> Nova ocorrência
                  </button>
                </div>
              ) : null}
              {ocorrencias.length === 0 ? (
                <div className="small texto-suave">Nenhuma ocorrência registrada.</div>
              ) : (
                <ul className="timeline">
                  {ocorrencias.map((o) => (
                    <li key={o.id}>
                      <div className="small">
                        <span className="etiqueta etiqueta-neutra me-1">{o.tipo || 'informação'}</span>
                        {o.visivel_publico ? <span className="etiqueta etiqueta-info me-1">público</span> : <span className="etiqueta etiqueta-neutra me-1">interno</span>}
                        {o.descricao}
                      </div>
                      <div className="quando">{formatarDataHora(o.criado_em)}{o.criado_por_nome ? ` · ${o.criado_por_nome}` : ''}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>

          <details className="sigep-card mb-3">
            <summary className="sigep-card-header" style={{ cursor: 'pointer' }}><h5 className="mb-0">Informações</h5></summary>
            <div className="sigep-card-body small">
              <div className="d-flex justify-content-between py-1"><span className="texto-suave">Criada por</span><span>{s.criado_por_nome || '—'}</span></div>
              {s.encerrado_por_nome ? <div className="d-flex justify-content-between py-1"><span className="texto-suave">Encerrada por</span><span>{s.encerrado_por_nome}</span></div> : null}
              {s.encerramento_observacao ? <div className="d-flex justify-content-between py-1"><span className="texto-suave">Observação do encerramento</span><span className="fw-semibold">{s.encerramento_observacao}</span></div> : null}
              {s.cancelada_em ? <div className="d-flex justify-content-between py-1"><span className="texto-suave">Cancelada em</span><span>{formatarDataHora(s.cancelada_em)}</span></div> : null}
              {s.cancelamento_motivo ? <div className="mt-1 texto-suave">Motivo do cancelamento: {s.cancelamento_motivo}</div> : null}
              {s.observacoes ? <div className="mt-2"><span className="texto-suave d-block">Observações</span>{s.observacoes}</div> : null}
            </div>
          </details>
        </div>
      </div>
      ) : null}

      {/* MODAIS */}
      <ModalBase
        aberto={Boolean(modalAcao)}
        titulo={modalAcao?.tipo === 'suspender' ? 'Suspender sessão' : modalAcao?.tipo === 'cancelar' ? 'Cancelar sessão' : modalAcao?.tipo === 'encerrar' ? 'Encerrar sessão' : modalAcao?.tipo === 'ocorrencia' ? 'Registrar ocorrência' : 'Ata da sessão'}
        aoFechar={() => setModalAcao(null)}
        bloqueado={ocupado}
        tamanho="lg"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModalAcao(null)}>Fechar</button>
            <button type="submit" form="form-acao-sessao" className={`btn ${modalAcao?.tipo === 'cancelar' ? 'btn-danger' : 'btn-sigep'}`} disabled={ocupado}>
              {ocupado ? 'Salvando...' : modalAcao?.tipo === 'enviar_ata' ? 'Salvar ata' : modalAcao?.tipo === 'ocorrencia' ? 'Registrar ocorrência' : modalAcao?.tipo === 'cancelar' ? 'Cancelar sessão' : modalAcao?.tipo === 'encerrar' ? 'Encerrar sessão' : 'Suspender sessão'}
            </button>
          </>
        )}
      >
        <form id="form-acao-sessao" onSubmit={confirmarModalAcao}>
          {modalAcao?.tipo === 'suspender' ? (
            <Campo rotulo="Motivo da suspensão (opcional)">
              <textarea className="form-control" rows="2" maxLength={1000} value={formAcao.motivo} onChange={(e) => setFormAcao((f) => ({ ...f, motivo: e.target.value }))} />
            </Campo>
          ) : null}
          {modalAcao?.tipo === 'cancelar' ? (
            <>
              <div className="alert alert-danger py-2 small">O cancelamento é definitivo. A sessão não poderá ser reaberta.</div>
              <Campo rotulo="Motivo do cancelamento" obrigatorio>
                <textarea className="form-control" rows="3" maxLength={1000} value={formAcao.motivo} onChange={(e) => setFormAcao((f) => ({ ...f, motivo: e.target.value }))} />
              </Campo>
            </>
          ) : null}
          {modalAcao?.tipo === 'encerrar' ? (
            <>
              <div className="alert alert-warning py-2 small">
                <i className="bi bi-exclamation-triangle me-1" />
                O encerramento é definitivo e só fica disponível após a conclusão de votações, discursos e apartes.
              </div>
              <Campo rotulo="Observação no telão (opcional)">
                <input className="form-control" maxLength={240} value={formAcao.observacao || ''} onChange={(e) => setFormAcao((f) => ({ ...f, observacao: e.target.value }))} placeholder="Ex.: Aprovada, Rejeitada, Suspensa..." />
                <div className="form-text">Essa observação será exibida no telão quando a sessão estiver encerrada.</div>
              </Campo>
              <div className="d-flex gap-2 flex-wrap">
                {['Aprovada', 'Rejeitada', 'Suspensa'].map((opcao) => (
                  <button key={opcao} type="button" className={`btn btn-sm ${formAcao.observacao === opcao ? 'btn-sigep' : 'btn-outline-secondary'}`} onClick={() => setFormAcao((f) => ({ ...f, observacao: opcao }))}>
                    {opcao}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {modalAcao?.tipo === 'enviar_ata' ? (
            <Campo rotulo="Ata da sessão" dica="Texto livre da ata. Pode ser preenchido durante ou após a sessão.">
              <textarea className="form-control" rows="12" value={formAcao.ata} onChange={(e) => setFormAcao((f) => ({ ...f, ata: e.target.value }))} />
            </Campo>
          ) : null}
          {modalAcao?.tipo === 'ocorrencia' ? (
            <>
              <div className="row g-2">
                <Campo rotulo="Tipo" className="col-md-4">
                  <select className="form-select" value={formAcao.tipo} onChange={(e) => setFormAcao((f) => ({ ...f, tipo: e.target.value }))}>
                    <option value="informacao">Informação</option>
                    <option value="comunicado">Comunicado</option>
                    <option value="advertencia">Advertência</option>
                    <option value="ocorrencia">Ocorrência</option>
                    <option value="outro">Outro</option>
                  </select>
                </Campo>
                <Campo rotulo="Descrição" className="col-md-8" obrigatorio>
                  <input className="form-control" maxLength={2000} value={formAcao.descricao} onChange={(e) => setFormAcao((f) => ({ ...f, descricao: e.target.value }))} />
                </Campo>
                <div className="col-12">
                  <div className="form-check">
                    <input id="oc-vis-publico" type="checkbox" className="form-check-input" checked={formAcao.visivelPublico}
                      onChange={(e) => setFormAcao((f) => ({ ...f, visivelPublico: e.target.checked }))} />
                    <label htmlFor="oc-vis-publico" className="form-check-label small">Exibir no telão e no portal público</label>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </form>
      </ModalBase>

      <ModalBase
        aberto={Boolean(modalPresenca)}
        titulo={modalPresenca ? `${ACOES_PRESENCA[modalPresenca.acao]?.rotulo} — ${modalPresenca.vereador.nome_exibicao || modalPresenca.vereador.nome_parlamentar}` : 'Presença'}
        aoFechar={() => setModalPresenca(null)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => { setModalPresenca(null); setJustificativa(''); }}>Cancelar</button>
            <button type="submit" form="form-presenca-acao" className={`btn ${modalPresenca?.acao === 'corrigir_ausente' ? 'btn-danger' : 'btn-sigep'}`} disabled={ocupado}>
              {ocupado ? 'Registrando...' : 'Confirmar'}
            </button>
          </>
        )}
      >
        <form id="form-presenca-acao" onSubmit={confirmarPresenca}>
          <p className="small texto-suave">{modalPresenca ? ACOES_PRESENCA[modalPresenca.acao]?.dica : ''}</p>
          <Campo rotulo="Justificativa" obrigatorio dica="A ação fica registrada na auditoria com sua identificação.">
            <textarea className="form-control" rows="3" maxLength={1000} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} />
          </Campo>
        </form>
      </ModalBase>
    </div>
  );
}
