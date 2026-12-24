import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, apiAuth, lerCredenciaisTablet, mensagemErro, salvarCredenciaisTablet } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useSessaoSocket } from '../../contexts/SocketContext.jsx';
import {
  formatarDataHora, formatarMs, formatarSegundos, gerarSegredoDispositivo, rotulo,
} from '../../utils/format.js';
import { AvatarComFallback, Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback } from '../../components/Ui.jsx';

const MSG_PRESENCA = {
  presenca: 'Presença registrada com sucesso.',
  saida: 'Saída temporária registrada.',
  retorno: 'Retorno à sessão registrado.',
};

function formatarRestante(ms) {
  if (ms <= 0) return '00:00';
  return formatarMs(ms);
}

export default function Tablet() {
  const { usuario, autenticado, carregando, ehTablet, login, sair } = useAuth();
  const [credenciais, setCredenciais] = useState(() => lerCredenciaisTablet());
  const [modo, setModo] = useState('ativar');
  const [ativacao, setAtivacao] = useState({ codigo: '' });
  const [formLogin, setFormLogin] = useState({ email: '', senha: '' });
  const [erroAuth, setErroAuth] = useState('');
  const [okAuth, setOkAuth] = useState('');
  const [ocupadoAuth, setOcupadoAuth] = useState(false);

  useEffect(() => {
    if (credenciais) setModo('entrar');
  }, [credenciais]);

  const ativar = async (e) => {
    e.preventDefault();
    setErroAuth(''); setOkAuth('');
    const codigo = ativacao.codigo.trim();
    if (!codigo) { setErroAuth('Informe o código de ativação fornecido pela administração.'); return; }
    setOcupadoAuth(true);
    try {
      const deviceSecret = gerarSegredoDispositivo(48);
      // O identificador do tablet é o gerado pelo servidor no cadastro (retornado na ativação).
      const { data } = await apiAuth.post('/dispositivos/ativar', { codigoAtivacao: codigo, deviceSecret, versaoApp: '1.0.0' });
      if (!data?.deviceId) throw new Error('O servidor não retornou a identificação do tablet.');
      const dados = { deviceId: data.deviceId, deviceSecret };
      salvarCredenciaisTablet(dados);
      setCredenciais(lerCredenciaisTablet());
      setAtivacao({ codigo: '' });
      setModo('entrar');
      setOkAuth('Tablet ativado. Agora entre com seu e-mail e senha parlamentar.');
    } catch (err) {
      setErroAuth(mensagemErro(err, 'Não foi possível ativar este tablet.'));
    } finally {
      setOcupadoAuth(false);
    }
  };

  const entrar = async (e) => {
    e.preventDefault();
    setErroAuth(''); setOkAuth('');
    if (!formLogin.email.trim() || !formLogin.senha) { setErroAuth('Informe e-mail e senha.'); return; }
    if (!credenciais) { setErroAuth('Ative o tablet primeiro com o código de ativação.'); return; }
    setOcupadoAuth(true);
    try {
      await login({
        email: formLogin.email.trim(), senha: formLogin.senha,
        deviceId: credenciais.deviceId, deviceSecret: credenciais.deviceSecret, tablet: true,
      });
      setFormLogin({ email: '', senha: '' });
    } catch (err) {
      setErroAuth(err.message || 'Não foi possível entrar.');
    } finally {
      setOcupadoAuth(false);
    }
  };

  const redefinirDispositivo = () => {
    if (!window.confirm('Remover as credenciais deste tablet? Será necessário ativar novamente com um novo código.')) return;
    salvarCredenciaisTablet(null);
    setCredenciais(null);
    setModo('ativar');
    setErroAuth(''); setOkAuth('');
  };

  const sairTablet = async () => {
    await sair();
  };

  if (carregando) return <Carregando texto="Verificando tablet..." />;

  if (!autenticado || !ehTablet) return (
    <div className="tablet-login-fundo">
      <div className="tablet-login-cartao">
        <div className="tablet-login-marca">
          <div className="tablet-login-escudo">S</div>
          <div>
            <strong>SIGEP</strong>
            <small>Tablet parlamentar</small>
          </div>
        </div>
        <h1 className="tablet-login-titulo">{credenciais ? 'Entrar no tablet' : 'Ativar tablet'}</h1>
        <p className="tablet-login-descricao">
          {credenciais
            ? 'Este tablet já está ativado. Entre com seu e-mail e senha parlamentar.'
            : 'Digite o código de ativação gerado pela administração do SIGEP.'}
        </p>
        <Feedback erro={erroAuth} sucesso={okAuth} aoFecharErro={() => setErroAuth('')} aoFecharSucesso={() => setOkAuth('')} />
        {!credenciais || modo === 'ativar' ? (
          <form onSubmit={ativar}>
            <Campo rotulo="Código de ativação" obrigatorio dica="Formato: XXXX-XXXX-XXXX (válido por 7 dias).">
              <input
                className="form-control tablet-login-input text-uppercase mono" autoComplete="off" spellCheck="false"
                autoCapitalize="characters" inputMode="text"
                value={ativacao.codigo} onChange={(e) => setAtivacao({ codigo: e.target.value })} placeholder="XXXX-XXXX-XXXX"
              />
            </Campo>
            <button type="submit" className="btn btn-sigep w-100 tablet-login-btn" disabled={ocupadoAuth}>
              {ocupadoAuth ? 'Ativando...' : 'Ativar este tablet'}
            </button>
            {credenciais ? (
              <button type="button" className="btn btn-link w-100 mt-2 tablet-login-link" onClick={() => setModo('entrar')}>Já tenho o tablet ativado</button>
            ) : null}
          </form>
        ) : (
          <form onSubmit={entrar}>
            <Campo rotulo="E-mail parlamentar" obrigatorio>
              <input type="email" className="form-control tablet-login-input" autoComplete="username" inputMode="email" autoCapitalize="none" value={formLogin.email} onChange={(e) => setFormLogin((f) => ({ ...f, email: e.target.value }))} />
            </Campo>
            <Campo rotulo="Senha" obrigatorio>
              <input type="password" className="form-control tablet-login-input" autoComplete="current-password" value={formLogin.senha} onChange={(e) => setFormLogin((f) => ({ ...f, senha: e.target.value }))} />
            </Campo>
            <button type="submit" className="btn btn-sigep w-100 tablet-login-btn" disabled={ocupadoAuth}>
              {ocupadoAuth ? 'Entrando...' : 'Entrar'}
            </button>
            <div className="tablet-login-acoes">
              <button type="button" className="btn btn-link tablet-login-link" onClick={() => setModo('ativar')}>Ativar outro código</button>
              <button type="button" className="btn btn-link tablet-login-link text-danger" onClick={redefinirDispositivo}>Esquecer este tablet</button>
            </div>
          </form>
        )}
        <div className="tablet-login-rodape">
          <a href="/login">Acesso administrativo</a>
          <span aria-hidden="true">·</span>
          <a href="/portal">Portal público</a>
        </div>
      </div>
    </div>
  );

  return (
    <TabletAtivo usuario={usuario} sair={sairTablet} />
  );
}

function TabletAtivo({ usuario, sair }) {
  const [ctx, setCtx] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [agora, setAgora] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const [tipoDiscursoId, setTipoDiscursoId] = useState('');
  const [tempoFala, setTempoFala] = useState('');
  const [tempoAparte, setTempoAparte] = useState(60);
  const [votoSelecionado, setVotoSelecionado] = useState(null);
  const timerDebounce = useRef(null);
  const carregandoRef = useRef(false);

  const carregar = useCallback(async (silencioso = true) => {
    if (carregandoRef.current) return;
    carregandoRef.current = true;
    if (!silencioso) setCarregando(true);
    try {
      const { data } = await api.get('/tablet/contexto');
      setCtx(data);
      const servidor = Date.parse(data.servidorEm || '') || Date.now();
      setOffset(servidor - Date.now());
      setAgora(Date.now());
      setErro((anterior) => (anterior && !anterior.startsWith('Sem comunicação') ? anterior : ''));
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível atualizar os dados do tablet.'));
    } finally {
      carregandoRef.current = false;
      setCarregando(false);
    }
  }, []);

  useEffect(() => { carregar(false); }, [carregar]);

  const agendar = useCallback(() => {
    if (timerDebounce.current) clearTimeout(timerDebounce.current);
    timerDebounce.current = setTimeout(() => carregar(true), 250);
  }, [carregar]);

  const sessaoId = ctx?.sessao?.id || null;
  useSessaoSocket({
    sessaoId,
    publico: false,
    ativo: Boolean(sessaoId),
    aoEvento: (nome) => { if (nome !== 'servidor:ola') agendar(); },
  });

  useEffect(() => {
    const t = setInterval(agendar, 5000);
    return () => clearInterval(t);
  }, [agendar]);

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!tipoDiscursoId && ctx?.tiposDiscursos?.length) {
      setTipoDiscursoId(ctx.tiposDiscursos[0].id);
    }
  }, [ctx?.tiposDiscursos, tipoDiscursoId]);

  // Limpa mensagens após alguns segundos
  useEffect(() => {
    if (!sucesso) return undefined;
    const t = setTimeout(() => setSucesso(''), 5000);
    return () => clearTimeout(t);
  }, [sucesso]);

  const agoraServidor = agora + offset;

  const executar = async (fn, msg) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      const r = await fn();
      if (msg) setSucesso(typeof msg === 'function' ? msg(r) : msg);
      await carregar(true);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível concluir a ação.'));
      await carregar(true);
    } finally {
      setOcupado(false);
    }
  };

  const acaoPresenca = (tipo) => executar(
    () => api.post(`/tablet/sessoes/${sessaoId}/${tipo}`, {}),
    MSG_PRESENCA[tipo],
  );

  const votar = async (voto) => {
    const va = ctx?.votacaoAberta;
    if (!va) return;
    setErro(''); setSucesso(''); setOcupado(true);
    setVotoSelecionado(voto);
    try {
      const { data } = await api.post(`/votacoes/${va.id}/votos`, { voto });
      setSucesso(data.jaRegistrado
        ? `Seu voto ${rotulo('voto', voto)} já estava registrado.`
        : `Voto ${rotulo('voto', voto)} registrado com sucesso.`);
      await carregar(true);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível registrar o voto.'));
      await carregar(true);
    } finally {
      setOcupado(false);
      setVotoSelecionado(null);
    }
  };

  const sessao = ctx?.sessao || null;
  const presenca = ctx?.presenca || null;

  const va = ctx?.votacaoAberta || null;
  const restanteVoto = useMemo(() => {
    if (!va?.encerraEm) return null;
    return Math.max(0, Date.parse(va.encerraEm) - agoraServidor);
  }, [va?.encerraEm, agoraServidor]);
  const votoTempoEsgotado = restanteVoto !== null && restanteVoto <= 0 && va?.status === 'aberta';

  const discursos = ctx?.discursos || null;
  const atual = discursos?.atual || null;
  const aparteAtivo = discursos?.aparteAtivo || null;
  const pendentes = discursos?.apartesPendentes || [];
  const proximos = discursos?.proximos || [];
  const souOrador = atual && atual.vereador_id === ctx?.vereador?.id;
  const meusApartesPendentes = pendentes.filter((a) => a.discurso_id === atual?.id);
  const minhaInscricao = (discursos?.inscricoes || ctx?.inscricoes || []).find((i) => i.minha && ['inscrito', 'em_fala'].includes(i.status));

  const restanteFala = useMemo(() => {
    if (!atual) return 0;
    if (atual.status !== 'em_andamento' || atual.em_aparte) return Math.max(0, Number(atual.restante_ms) || 0);
    return Math.max(0, Number(atual.restante_ms) - ((agora + offset) - Date.parse(ctx?.servidorEm || '')));
  }, [atual, agora, offset, ctx?.servidorEm]);

  const restanteAparte = useMemo(() => {
    if (!aparteAtivo) return 0;
    return Math.max(0, Number(aparteAtivo.restante_ms) - ((agora + offset) - Date.parse(ctx?.servidorEm || '')));
  }, [aparteAtivo, agora, offset, ctx?.servidorEm]);

  const alertaFala = atual?.status === 'em_andamento' && !atual.em_aparte && restanteFala <= 60000 && restanteFala > 0;

  if (carregando && !ctx) return <Carregando texto="Carregando dados da sessão..." />;

  return (
    <div className="tablet-shell">
      <header className="tablet-topo">
        <div className="tablet-topo-conteudo">
          <div className="d-flex align-items-center gap-2">
            <div className="tablet-topo-logo">S</div>
            <div>
              <div className="fw-bold lh-1">SIGEP · Tablet</div>
              <div className="small tablet-topo-usuario">{usuario?.nome}{usuario?.vereador?.partido_sigla ? ` · ${usuario.vereador.partido_sigla}` : ''}</div>
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-outline-light tablet-topo-sair" onClick={sair}>
            <i className="bi bi-box-arrow-right me-1" /> Sair
          </button>
        </div>
      </header>

      <main className="tablet-conteudo">
        <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

        {!sessao ? (
          <div className="tablet-cartao">
            <Vazio icone="bi-calendar-x" titulo="Nenhuma sessão ativa no momento">
              Aguarde o início da sessão pelo operador do plenário. Esta tela atualiza automaticamente.
            </Vazio>
          </div>
        ) : (
          <>
            <div className="tablet-cartao">
              <div className="d-flex justify-content-between gap-2 flex-wrap align-items-start">
                <div>
                  <div className="small texto-suave text-uppercase fw-bold">{sessao.tipoNome} · {sessao.numero}/{sessao.ano}</div>
                  <div className="fs-5 fw-bold">{sessao.titulo}</div>
                  <div className="small texto-suave">
                    <i className="bi bi-geo-alt me-1" />{sessao.local || 'Plenário'} · {formatarDataHora(sessao.inicioEm || sessao.data)}
                  </div>
                </div>
                <div className="text-end">
                  <StatusBadge valor={sessao.situacao} rotulo={rotulo('sessaoSituacao', sessao.situacao)} />
                  <div className="small texto-suave mt-1">
                    {ctx.etapas?.find((e) => e.chave === sessao.etapaAtualChave)?.nome || sessao.etapaAtualChave || ''}
                  </div>
                </div>
              </div>
            </div>

            {sessao.situacao === 'suspensa' ? (
              <div className="alert alert-warning py-2 small"><i className="bi bi-pause-circle me-1" />A sessão está suspensa. Aguarde a retomada.</div>
            ) : null}

            {/* PRESENÇA */}
            <section className="tablet-cartao">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h2 className="h6 fw-bold mb-0"><i className="bi bi-person-check me-2" />Minha presença</h2>
                {presenca ? <StatusBadge valor={presenca.em_saida_temporaria ? 'ausente_temporario' : presenca.status} rotulo={presenca.em_saida_temporaria ? 'Saída temporária' : rotulo('presencaStatus', presenca.status)} /> : null}
              </div>
              {presenca ? (
                <div className="row g-2 small mb-3">
                  <div className="col-6 col-md-4"><div className="tablet-dado"><span>Registrada em</span><strong>{formatarDataHora(presenca.registrado_em)}</strong></div></div>
                  <div className="col-6 col-md-4"><div className="tablet-dado"><span>Origem</span><strong>{presenca.origem || '—'}</strong></div></div>
                  <div className="col-12 col-md-4"><div className="tablet-dado"><span>Presentes / quórum</span><strong>{ctx.quorum?.presentes ?? 0} de {ctx.quorum?.totalMembros ?? 0}</strong></div></div>
                  {presenca.justificativa ? <div className="col-12"><div className="tablet-dado"><span>Observação</span><strong>{presenca.justificativa}</strong></div></div> : null}
                </div>
              ) : <p className="small texto-suave">Você não consta na lista de participantes desta sessão.</p>}

              {presenca && presenca.status === 'licenciado' ? (
                <div className="alert alert-info py-2 small mb-0">Sua presença está registrada como licenciado. Procure a Secretaria.</div>
              ) : null}
              {presenca && presenca.status === 'justificado' ? (
                <div className="alert alert-warning py-2 small mb-0">Sua ausência está registrada como justificada. Procure a Secretaria para retornar à sessão.</div>
              ) : null}

              {presenca && sessao.situacao === 'em_andamento' && !['licenciado', 'justificado'].includes(presenca.status) ? (
                <div className="d-grid gap-2 d-md-flex">
                  {!(presenca.status === 'presente' && !presenca.em_saida_temporaria) ? (
                    <button type="button" className="btn btn-sigep" disabled={ocupado} onClick={() => acaoPresenca('presenca')}>
                      <i className="bi bi-check2-circle me-1" /> Registrar presença
                    </button>
                  ) : null}
                  {presenca.status === 'presente' && !presenca.em_saida_temporaria ? (
                    <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => acaoPresenca('saida')}>
                      <i className="bi bi-box-arrow-right me-1" /> Saída temporária
                    </button>
                  ) : null}
                  {presenca.em_saida_temporaria ? (
                    <button type="button" className="btn btn-sigep" disabled={ocupado} onClick={() => acaoPresenca('retorno')}>
                      <i className="bi bi-box-arrow-in-left me-1" /> Retornar à sessão
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* VOTAÇÃO */}
            <section className="tablet-cartao tablet-votacao">
              <h2 className="h6 fw-bold mb-2"><i className="bi bi-check2-square me-2" />Votação em andamento</h2>
              {!va ? (
                <div className="small texto-suave">Nenhuma votação aberta neste momento. Você será avisado automaticamente quando uma votação for aberta.</div>
              ) : (
                <>
                  <div className="d-flex justify-content-between gap-2 flex-wrap align-items-start mb-2">
                    <div>
                      <div className="tablet-voto-titulo">{va.titulo}</div>
                      <div className="small texto-suave">
                        {rotulo('modalidade', va.modalidade)} · {va.secreta ? 'Secreta' : va.modalidade === 'nominal' ? 'Pública' : 'Sem urna'} · {va.turno}º turno{va.emBloco ? ' · Em bloco' : ''}
                      </div>
                    </div>
                    {restanteVoto !== null ? (
                      <div className={`tablet-timer ${restanteVoto <= 15000 ? 'alerta' : ''} ${restanteVoto <= 0 ? 'esgotado' : ''}`} title="Tempo restante (servidor)">
                        <i className="bi bi-hourglass-split me-1" />{formatarRestante(restanteVoto)}
                      </div>
                    ) : null}
                  </div>

                  {(va.materias || []).length ? (
                    <ul className="small mb-3 ps-3">
                      {(va.materias || []).map((m) => (
                        <li key={m.materiaId}><strong>{m.tipoSigla} {m.numero}/{m.ano}</strong> — {m.ementa}</li>
                      ))}
                    </ul>
                  ) : null}

                  {va.modalidade === 'simbolica' ? (
                    <div className="alert alert-info py-2 small mb-0">Votação simbólica: o resultado será declarado pela presidência, sem registro individual de voto.</div>
                  ) : (
                    <>
                      {va.minhaParticipacao?.jaVotou ? (
                        <div className="alert alert-success py-2 small mb-2">
                          <i className="bi bi-check2-circle me-1" />
                          {va.secreta
                            ? 'Seu voto secreto foi registrado. O sigilo é garantido pelo sistema.'
                            : <>Voto registrado: <strong>{rotulo('voto', va.minhaParticipacao.voto)}</strong>.</>}
                        </div>
                      ) : va.minhaParticipacao?.situacao && va.minhaParticipacao.situacao !== 'apto' ? (
                        <div className="alert alert-warning py-2 small mb-2">
                          Você não está apto a votar nesta votação ({rotulo('presencaStatus', va.minhaParticipacao.situacao) === '—' ? va.minhaParticipacao.situacao : va.minhaParticipacao.situacao}).
                          {va.minhaParticipacao.motivo ? ` Motivo: ${va.minhaParticipacao.motivo}` : ''}
                        </div>
                      ) : null}

                      {!va.minhaParticipacao?.jaVotou && va.minhaParticipacao?.situacao === 'apto' ? (
                        <div className="tablet-botoes-voto">
                          <button type="button" className="botao-voto sim" disabled={ocupado || votoTempoEsgotado} onClick={() => votar('sim')}>
                            <i className="bi bi-hand-thumbs-up-fill" /> SIM
                            {votoSelecionado === 'sim' && ocupado ? <span className="spinner-border spinner-border-sm ms-2" /> : null}
                          </button>
                          <button type="button" className="botao-voto nao" disabled={ocupado || votoTempoEsgotado} onClick={() => votar('nao')}>
                            <i className="bi bi-hand-thumbs-down-fill" /> NÃO
                            {votoSelecionado === 'nao' && ocupado ? <span className="spinner-border spinner-border-sm ms-2" /> : null}
                          </button>
                          {va.regras?.permitirAbstencao !== false ? (
                            <button type="button" className="botao-voto abstencao" disabled={ocupado || votoTempoEsgotado} onClick={() => votar('abstencao')}>
                              <i className="bi bi-dash-circle-fill" /> ABSTENÇÃO
                              {votoSelecionado === 'abstencao' && ocupado ? <span className="spinner-border spinner-border-sm ms-2" /> : null}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      {!va.minhaParticipacao ? (
                        <div className="alert alert-warning py-2 small mb-0">Você não integra a lista de votantes desta votação.</div>
                      ) : null}
                      {votoTempoEsgotado ? <div className="small text-danger mt-2">O tempo da votação se esgotou. Aguarde o encerramento pelo operador.</div> : null}
                    </>
                  )}

                  {!va.secreta && va.contagem ? (
                    <div className="row g-2 mt-3 text-center">
                      <div className="col-4"><div className="tablet-dado"><span>SIM</span><strong className="text-success">{va.contagem.sim ?? 0}</strong></div></div>
                      <div className="col-4"><div className="tablet-dado"><span>NÃO</span><strong className="text-danger">{va.contagem.nao ?? 0}</strong></div></div>
                      <div className="col-4"><div className="tablet-dado"><span>ABSTENÇÕES</span><strong>{va.contagem.abstencao ?? 0}</strong></div></div>
                    </div>
                  ) : null}
                  {va.secreta ? <div className="small texto-suave mt-3"><i className="bi bi-shield-lock me-1" />Votação secreta: os votos não são associados aos parlamentares em nenhuma consulta.</div> : null}
                </>
              )}
            </section>

            {/* DISCURSOS */}
            <section className="tablet-cartao">
              <h2 className="h6 fw-bold mb-2"><i className="bi bi-mic me-2" />Pronunciamentos</h2>
              {!atual ? (
                <div className="small texto-suave mb-3">Nenhum pronunciamento em andamento.</div>
              ) : (
                <div className="border rounded-3 p-3 mb-3 bg-light">
                  <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
                    <div className="d-flex align-items-center gap-2">
                      <AvatarComFallback nome={atual.nome_parlamentar} fotoUrl={atual.foto_url} />
                      <div>
                        <div className="fw-bold">{atual.nome_parlamentar} {souOrador ? <span className="etiqueta etiqueta-info ms-1">Você</span> : null}</div>
                        <div className="small texto-suave">{atual.tipo_nome} · {atual.partido_sigla || 'Sem partido'}</div>
                      </div>
                    </div>
                    <div className="text-end">
                      <span className="etiqueta etiqueta-neutra me-2">{atual.em_aparte ? 'Em aparte' : rotulo('discursoStatus', atual.status)}</span>
                      <span className={`relogio-discurso ${restanteFala <= 0 ? 'esgotado' : alertaFala ? 'alerta' : ''}`} style={{ fontSize: '1.35rem' }}>
                        {formatarRestante(restanteFala)}
                      </span>
                    </div>
                  </div>
                  {aparteAtivo ? (
                    <div className="alert alert-warning py-2 small mt-2 mb-0 d-flex justify-content-between align-items-center gap-2 flex-wrap">
                      <span><i className="bi bi-chat-dots me-1" /><strong>Aparte de {aparteAtivo.nome_parlamentar}</strong> em curso</span>
                      <strong className="mono">{formatarRestante(restanteAparte)}</strong>
                    </div>
                  ) : null}
                </div>
              )}

              {atual && !souOrador && atual.status === 'em_andamento' && !atual.em_aparte && !aparteAtivo ? (
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold small mb-2">Solicitar aparte ao orador</div>
                  <div className="d-flex gap-2 align-items-end flex-wrap">
                    <div>
                      <label className="form-label small mb-1">Tempo (s)</label>
                      <input type="number" min="5" max="600" className="form-control form-control-sm" style={{ width: 110 }} value={tempoAparte} onChange={(e) => setTempoAparte(e.target.value)} />
                    </div>
                    <button type="button" className="btn btn-sigep" disabled={ocupado || sessao.situacao !== 'em_andamento'} onClick={() => executar(() => api.post(`/tablet/discursos/${atual.id}/apartes`, { tempoSeg: Number(tempoAparte) || 60 }), 'Solicitação de aparte enviada ao orador.')}>
                      <i className="bi bi-chat-left-text me-1" /> Solicitar aparte
                    </button>
                  </div>
                </div>
              ) : null}
              {atual && aparteAtivo && aparteAtivo.vereador_id === ctx?.vereador?.id ? (
                <div className="alert alert-info py-2 small mb-3"><i className="bi bi-mic me-1" />Seu aparte está em curso. Tempo restante: <strong>{formatarRestante(restanteAparte)}</strong></div>
              ) : null}

              {souOrador && meusApartesPendentes.length ? (
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold small mb-2">Solicitações de aparte ao seu pronunciamento</div>
                  {meusApartesPendentes.map((a) => (
                    <div key={a.id} className="d-flex justify-content-between align-items-center gap-2 flex-wrap py-1">
                      <span className="small"><strong>{a.nome_parlamentar}</strong> — {a.tempo_seg}s</span>
                      <span className="d-flex gap-1">
                        <button type="button" className="btn btn-sm btn-sigep" disabled={ocupado} onClick={() => executar(() => api.post(`/tablet/discursos/apartes/${a.id}/responder`, { autorizar: true, tempoSeg: a.tempo_seg || 60 }), 'Aparte autorizado.')}>Autorizar</button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} onClick={() => executar(() => api.post(`/tablet/discursos/apartes/${a.id}/responder`, { autorizar: false }), 'Aparte negado.')}>Negar</button>
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="row g-3">
                <div className="col-md-6">
                  <div className="fw-semibold small mb-2">Inscrever-se para falar</div>
                  {minhaInscricao ? (
                    <div className="alert alert-success py-2 small mb-0">Você já está inscrito na fila (posição {minhaInscricao.ordem}).</div>
                  ) : sessao.situacao !== 'em_andamento' ? (
                    <div className="small texto-suave">A inscrição está disponível com a sessão em andamento.</div>
                  ) : (
                    <div className="d-grid gap-2">
                      <select className="form-select" value={tipoDiscursoId} onChange={(e) => setTipoDiscursoId(e.target.value)}>
                        <option value="">Selecione o tipo de pronunciamento...</option>
                        {(ctx.tiposDiscursos || []).map((t) => (
                          <option key={t.id} value={t.id}>{t.nome} ({formatarSegundos(t.tempo_padrao_seg)})</option>
                        ))}
                      </select>
                      <input type="number" min="5" max="7200" className="form-control" placeholder="Tempo desejado em segundos (opcional)" value={tempoFala} onChange={(e) => setTempoFala(e.target.value)} />
                      <button
                        type="button" className="btn btn-sigep" disabled={ocupado || !tipoDiscursoId}
                        onClick={async () => {
                          await executar(
                            () => api.post('/tablet/discursos/inscricoes', {
                              sessaoId, tipoDiscursoId,
                              ...(tempoFala !== '' ? { tempoSolicitadoSeg: Number(tempoFala) } : {}),
                            }),
                            'Inscrição realizada. Aguarde ser chamado.',
                          );
                          setTempoFala('');
                        }}
                      >
                        <i className="bi bi-mic me-1" /> Inscrever-me
                      </button>
                    </div>
                  )}
                </div>
                <div className="col-md-6">
                  <div className="fw-semibold small mb-2">Fila de pronunciamentos</div>
                  {proximos.length === 0 ? <div className="small texto-suave">Ninguém inscrito.</div> : (
                    <ol className="small ps-3 mb-0">
                      {proximos.slice(0, 6).map((p) => (
                        <li key={p.id} className={p.vereador_id === ctx?.vereador?.id ? 'fw-bold' : ''}>
                          {p.nome_parlamentar} — {p.tipo_nome} ({formatarSegundos(p.tempo_seg)})
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            </section>

            {/* VOTAÇÕES DA SESSÃO */}
            <section className="tablet-cartao">
              <h2 className="h6 fw-bold mb-2"><i className="bi bi-clock-history me-2" />Votações desta sessão</h2>
              {(ctx.votacoes || []).length === 0 ? <div className="small texto-suave">Nenhuma votação registrada ainda.</div> : (
                <div className="table-responsive">
                  <table className="table table-sm tabela-compacta align-middle mb-0">
                    <thead><tr><th>Título</th><th>Status</th><th>Resultado</th><th className="text-end">SIM / NÃO / ABST.</th></tr></thead>
                    <tbody>
                      {(ctx.votacoes || []).map((v) => (
                        <tr key={v.id} className={v.id === va?.id ? 'table-warning' : ''}>
                          <td><div className="fw-semibold">{v.titulo}</div><div className="small texto-suave">{rotulo('modalidade', v.modalidade)} · {v.secreta ? 'Secreta' : 'Pública'} · {v.turno}º turno</div></td>
                          <td><StatusBadge valor={v.status} rotulo={rotulo('votacaoStatus', v.status)} /></td>
                          <td><StatusBadge valor={v.resultado} rotulo={v.resultado ? rotulo('resultado', v.resultado) : '—'} /></td>
                          <td className="text-end small">{v.status === 'encerrada' ? <><strong>{v.sim ?? 0}</strong> / <strong>{v.nao ?? 0}</strong> / <strong>{v.abstencao ?? 0}</strong></> : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
