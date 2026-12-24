import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora } from '../../utils/format.js';
import { Carregando, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const TIPOS = [
  { valor: 'aviso', rotulo: 'Aviso administrativo', icone: 'bi-bell' },
  { valor: 'sessao', rotulo: 'Sessão', icone: 'bi-calendar-event' },
  { valor: 'votacao', rotulo: 'Votação', icone: 'bi-check2-square' },
  { valor: 'aparte_solicitado', rotulo: 'Aparte solicitado', icone: 'bi-chat-dots' },
];

const META_TIPO = Object.fromEntries(TIPOS.map((t) => [t.valor, t]));

const FORM_VAZIO = { usuarioId: '', tipo: 'aviso', titulo: '', mensagem: '' };

export default function Notificacoes() {
  const { usuario: usuarioAtual, temPermissao } = useAuth();
  const podeEnviar = temPermissao('notificacoes.usar');
  const podeVerUsuarios = temPermissao('usuarios.ver');

  const [itens, setItens] = useState([]);
  const [naoLidas, setNaoLidas] = useState(0);
  const [filtro, setFiltro] = useState('todas');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const [usuarios, setUsuarios] = useState([]);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(FORM_VAZIO);
  const [erroForm, setErroForm] = useState('');
  const [expandida, setExpandida] = useState(null);
  const debounce = useRef(null);

  const carregar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCarregando(true);
    try {
      const { data } = await api.get('/notificacoes');
      setItens(data.itens || []);
      setNaoLidas(data.naoLidas || 0);
      setErro('');
    } catch (e) {
      if (!silencioso) setErro(mensagemErro(e, 'Não foi possível carregar as notificações.'));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  // Atualizações periódicas suaves para refletir notificações criadas pelo servidor
  useEffect(() => {
    const t = setInterval(() => { carregar(true); }, 20000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    if (!podeEnviar || !podeVerUsuarios) return;
    api.get('/usuarios', { params: { limite: 100 } })
      .then(({ data }) => setUsuarios(data.itens || []))
      .catch(() => setUsuarios([]));
  }, [podeEnviar, podeVerUsuarios]);

  useEffect(() => {
    if (!sucesso) return undefined;
    const t = setTimeout(() => setSucesso(''), 4500);
    return () => clearTimeout(t);
  }, [sucesso]);

  const lista = useMemo(() => {
    if (filtro === 'naoLidas') return itens.filter((n) => !n.lida_em);
    if (filtro === 'lidas') return itens.filter((n) => n.lida_em);
    return itens;
  }, [itens, filtro]);

  const executar = async (fn, msg) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await fn();
      if (msg) setSucesso(msg);
      await carregar(true);
      return true;
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível concluir a ação.'));
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const marcarLida = async (n) => {
    if (n.lida_em) return;
    try {
      await api.post(`/notificacoes/${n.id}/lida`);
      setItens((listaAtual) => listaAtual.map((x) => (x.id === n.id ? { ...x, lida_em: new Date().toISOString() } : x)));
      setNaoLidas((n0) => Math.max(0, n0 - 1));
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível marcar a notificação como lida.'));
    }
  };

  const marcarTodas = async () => {
    if (naoLidas === 0) return;
    if (!window.confirm(`Marcar todas as ${naoLidas} notificação(ões) não lida(s) como lidas?`)) return;
    await executar(() => api.post('/notificacoes/marcar-todas-lidas'), 'Todas as notificações foram marcadas como lidas.');
  };

  const abrirNova = () => {
    setForm({ ...FORM_VAZIO, usuarioId: usuarioAtual?.id || '' });
    setErroForm('');
    setModal(true);
  };

  const enviar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (!form.titulo.trim() || form.titulo.trim().length < 2) { setErroForm('Informe o título da notificação.'); return; }
    if (form.titulo.trim().length > 160) { setErroForm('O título deve ter no máximo 160 caracteres.'); return; }
    setOcupado(true);
    try {
      const payload = {
        tipo: form.tipo,
        titulo: form.titulo.trim(),
        mensagem: form.mensagem.trim() || null,
      };
      if (form.usuarioId && form.usuarioId !== usuarioAtual?.id) payload.usuarioId = form.usuarioId;
      await api.post('/notificacoes', payload);
      setModal(false);
      setSucesso(form.usuarioId === usuarioAtual?.id ? 'Notificação criada para você.' : 'Notificação enviada ao usuário selecionado.');
      await carregar(true);
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível enviar a notificação.'));
    } finally {
      setOcupado(false);
    }
  };

  const alternar = (n) => {
    setExpandida((atual) => (atual === n.id ? null : n.id));
    marcarLida(n);
  };

  const metaTipo = (tipo) => META_TIPO[tipo] || { icone: 'bi-bell', rotulo: tipo || 'Aviso' };

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Notificações</h1>
          <p>Avisos e comunicações internas do sistema. Notificações não lidas aparecem no sino do topo.</p>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="btn btn-outline-sigep btn-sm" onClick={() => carregar()} disabled={carregando}>
            <i className="bi bi-arrow-clockwise me-1" /> Atualizar
          </button>
          {naoLidas > 0 ? (
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={ocupado} onClick={marcarTodas}>
              <i className="bi bi-check2-all me-1" /> Marcar todas como lidas ({naoLidas})
            </button>
          ) : null}
          {podeEnviar ? (
            <button type="button" className="btn btn-sigep btn-sm" onClick={abrirNova}>
              <i className="bi bi-plus-lg me-1" /> Nova notificação
            </button>
          ) : null}
        </div>
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Filtro</label>
              <SelectIcone valor={filtro} aoMudar={setFiltro}
                opcoes={[
                  { valor: 'todas', rotulo: `Todas (${itens.length})` },
                  { valor: 'naoLidas', rotulo: `Não lidas (${naoLidas})` },
                  { valor: 'lidas', rotulo: `Lidas (${Math.max(0, itens.length - naoLidas)})` },
                ]} />
            </div>
            <div className="col-md-8 small texto-suave">
              <i className="bi bi-info-circle me-1" />
              {podeEnviar
                ? 'Você pode criar avisos para o seu próprio usuário ou, se tiver permissão de consulta de usuários, para outro destinatário.'
                : 'Você pode consultar e marcar suas notificações como lidas. Criar notificações exige a permissão notificacoes.usar.'}
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-header d-flex justify-content-between align-items-center">
          <h5 className="mb-0">Suas notificações</h5>
          <span className={`etiqueta ${naoLidas > 0 ? 'etiqueta-aviso' : 'etiqueta-neutra'}`}>{naoLidas} não lida(s)</span>
        </div>
        <div className="sigep-card-body p-0">
          {carregando && !itens.length ? <div className="p-4"><Carregando texto="Carregando notificações..." /></div> : null}
          {!carregando && lista.length === 0 ? (
            <Vazio icone="bi-bell-slash" titulo={itens.length === 0 ? 'Nenhuma notificação recebida' : 'Nenhuma notificação neste filtro'}>
              {itens.length === 0 ? 'Avisos sobre sessões, votações e solicitações de aparte aparecerão aqui.' : 'Selecione outro filtro para visualizar suas notificações.'}
            </Vazio>
          ) : null}
          {lista.length ? (
            <div className="list-group list-group-flush">
              {lista.map((n) => {
                const mt = metaTipo(n.tipo);
                const aberta = expandida === n.id;
                const lida = Boolean(n.lida_em);
                return (
                  <div key={n.id} className={`list-group-item ${lida ? '' : 'bg-light'}`}>
                    <div className="d-flex align-items-start gap-2">
                      <div className={`kpi-icone flex-shrink-0 ${lida ? 'texto-suave' : ''}`} style={{ width: 38, height: 38 }}>
                        <i className={`bi ${mt.icone}`} />
                      </div>
                      <button type="button" className="btn btn-link p-0 text-start text-decoration-none flex-grow-1" style={{ color: 'inherit', whiteSpace: 'normal' }}
                        onClick={() => alternar(n)}>
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <span className={`fw-semibold small ${lida ? 'texto-suave' : ''}`}>{n.titulo}</span>
                          {!lida ? <span className="etiqueta etiqueta-aviso">Nova</span> : null}
                          <span className="etiqueta etiqueta-info">{mt.rotulo}</span>
                        </div>
                        {n.mensagem ? (
                          <div className={`small mt-1 ${lida ? 'texto-suave' : ''}`} style={aberta ? { whiteSpace: 'pre-wrap' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {n.mensagem}
                          </div>
                        ) : null}
                        <div className="small texto-suave mt-1">
                          {formatarDataHora(n.criado_em)}
                          {lida ? ` · lida em ${formatarDataHora(n.lida_em)}` : ' · não lida'}
                        </div>
                      </button>
                      <div className="d-flex flex-column gap-1 align-items-end">
                        {!lida ? (
                          <button type="button" className="btn btn-sm btn-outline-sigep" title="Marcar como lida" onClick={() => marcarLida(n)}>
                            <i className="bi bi-check2" />
                          </button>
                        ) : (
                          <span className="small texto-suave" title="Notificação lida"><i className="bi bi-check2-all" /></span>
                        )}
                        <button type="button" className="btn btn-sm btn-outline-secondary" title={aberta ? 'Recolher' : 'Ver detalhes'}
                          onClick={() => setExpandida(aberta ? null : n.id)}>
                          <i className={`bi ${aberta ? 'bi-chevron-up' : 'bi-chevron-down'}`} />
                        </button>
                      </div>
                    </div>
                    {aberta ? (
                      <div className="mt-2 ms-5 ps-1">
                        {n.dados && Object.keys(n.dados).length ? (
                          <>
                            <div className="small fw-semibold texto-suave">Dados vinculados</div>
                            <pre className="bg-white border rounded-3 p-2 small mb-0 mt-1" style={{ maxHeight: 220, overflow: 'auto' }}>
                              {JSON.stringify(n.dados, null, 2)}
                            </pre>
                          </>
                        ) : <div className="small texto-suave">Sem dados adicionais.</div>}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <ModalBase
        aberto={modal}
        titulo="Nova notificação"
        aoFechar={() => setModal(false)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-notificacao" className="btn btn-sigep" disabled={ocupado}>
              {ocupado ? 'Enviando...' : 'Criar notificação'}
            </button>
          </>
        )}
      >
        <form id="form-notificacao" onSubmit={enviar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <Campo rotulo="Destinatário">
            <SelectIcone valor={form.usuarioId} aoMudar={(v) => setForm((f) => ({ ...f, usuarioId: v }))}
              opcoes={[
                { valor: usuarioAtual?.id || '', rotulo: `Eu (${usuarioAtual?.nome || 'usuário atual'})` },
                ...usuarios
                  .filter((u) => u.id !== usuarioAtual?.id && u.ativo)
                  .map((u) => ({ valor: u.id, rotulo: `${u.nome} — ${u.email}` })),
              ]} />
          </Campo>
          <Campo rotulo="Tipo">
            <SelectIcone valor={form.tipo} aoMudar={(v) => setForm((f) => ({ ...f, tipo: v }))}
              opcoes={TIPOS.map((t) => ({ valor: t.valor, rotulo: t.rotulo }))} />
          </Campo>
          <Campo rotulo="Título" obrigatorio>
            <input className="form-control" maxLength={160} value={form.titulo}
              onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))} />
          </Campo>
          <Campo rotulo="Mensagem">
            <textarea className="form-control" rows="3" maxLength={2000} value={form.mensagem}
              onChange={(e) => setForm((f) => ({ ...f, mensagem: e.target.value }))} />
          </Campo>
          <div className="small texto-suave">
            <i className="bi bi-info-circle me-1" />A notificação é registrada no banco e aparece na lista do destinatário. Se ele estiver conectado, é sinalizada em tempo real.
          </div>
        </form>
      </ModalBase>
    </div>
  );
}
