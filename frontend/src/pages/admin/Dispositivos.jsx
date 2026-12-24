import { useCallback, useEffect, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora, rotulo } from '../../utils/format.js';
import { Carregando, Pessoa, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const SITUACOES = [
  { valor: 'pendente', rotulo: 'Pendente de ativação' },
  { valor: 'ativo', rotulo: 'Ativo' },
  { valor: 'bloqueado', rotulo: 'Bloqueado' },
  { valor: 'inativo', rotulo: 'Inativo' },
];

const FORM_VAZIO = { nome: '', descricao: '', vereadorId: '' };

export default function Dispositivos() {
  const { temPermissao } = useAuth();
  const podeGerenciar = temPermissao('dispositivos.gerenciar');

  const [itens, setItens] = useState([]);
  const [vereadores, setVereadores] = useState([]);
  const [filtros, setFiltros] = useState({ texto: '', situacao: '' });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const debounce = useRef(null);

  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [erroForm, setErroForm] = useState('');

  const [modalVincular, setModalVincular] = useState(null);
  const [vereadorVincular, setVereadorVincular] = useState('');

  const [codigoModal, setCodigoModal] = useState(null); // { dispositivo, codigoAtivacao }
  const [copiado, setCopiado] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = {};
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      if (filtros.situacao) params.situacao = filtros.situacao;
      const { data } = await api.get('/dispositivos', { params });
      setItens(data.itens || []);
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar os dispositivos.'));
    } finally {
      setCarregando(false);
    }
  }, [filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    if (!podeGerenciar) return;
    api.get('/vereadores', { params: { limite: 200 } })
      .then(({ data }) => setVereadores(data.itens || []))
      .catch(() => setVereadores([]));
  }, [podeGerenciar]);

  const filtrar = (novo) => {
    setFiltros(novo);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const abrirNovo = () => {
    setEditando(null);
    setForm(FORM_VAZIO);
    setErroForm('');
    setModal(true);
  };

  const abrirEdicao = (d) => {
    setEditando(d);
    setForm({ nome: d.nome || '', descricao: d.descricao || '', vereadorId: d.vereador_id || '' });
    setErroForm('');
    setModal(true);
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (form.nome.trim().length < 2) { setErroForm('Informe o nome/identificação do tablet (mínimo 2 caracteres).'); return; }
    setOcupado(true);
    try {
      if (editando) {
        await api.put(`/dispositivos/${editando.id}`, { nome: form.nome.trim(), descricao: form.descricao.trim() || null });
        setSucesso('Tablet atualizado.');
      } else {
        const { data } = await api.post('/dispositivos', {
          nome: form.nome.trim(),
          descricao: form.descricao.trim() || null,
          vereadorId: form.vereadorId || undefined,
        });
        setSucesso('Tablet cadastrado. Entregue o código de ativação ao operador do tablet.');
        if (data.codigoAtivacao) setCodigoModal({ dispositivo: data.dispositivo, codigoAtivacao: data.codigoAtivacao });
      }
      setModal(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar o tablet.'));
    } finally {
      setOcupado(false);
    }
  };

  const executarAcao = async (fn, msg, aoConcluir) => {
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      const r = await fn();
      if (msg) setSucesso(msg);
      await carregar();
      if (aoConcluir) aoConcluir(r);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível concluir a ação.'));
      await carregar();
    } finally {
      setOcupado(false);
    }
  };

  const bloquear = (d) => {
    if (!window.confirm(`Bloquear o tablet “${d.nome}”? O parlamentar não conseguirá votar até o desbloqueio.`)) return;
    executarAcao(() => api.post(`/dispositivos/${d.id}/bloquear`), 'Tablet bloqueado.');
  };
  const desbloquear = (d) => {
    if (!window.confirm(`Desbloquear o tablet “${d.nome}”?`)) return;
    executarAcao(() => api.post(`/dispositivos/${d.id}/desbloquear`), 'Tablet desbloqueado.');
  };
  const desvincular = (d) => {
    if (!window.confirm(`Desvincular o tablet “${d.nome}” do parlamentar? Será necessário gerar novo código de ativação.`)) return;
    executarAcao(() => api.post(`/dispositivos/${d.id}/desvincular`), 'Tablet desvinculado.');
  };
  const regenerar = (d) => {
    if (!window.confirm(`Gerar novo código de ativação para “${d.nome}”? O código atual perderá a validade.`)) return;
    executarAcao(
      () => api.post(`/dispositivos/${d.id}/regenerar-codigo`),
      'Novo código de ativação gerado.',
      (r) => { if (r?.data?.codigoAtivacao) setCodigoModal({ dispositivo: r.data.dispositivo || d, codigoAtivacao: r.data.codigoAtivacao }); },
    );
  };
  const excluir = (d) => {
    if (!window.confirm(`Excluir o tablet “${d.nome}”? O histórico de auditoria é preservado.`)) return;
    executarAcao(() => api.delete(`/dispositivos/${d.id}`), 'Tablet excluído.');
  };

  const confirmarVincular = async (e) => {
    e.preventDefault();
    if (!modalVincular) return;
    if (!vereadorVincular) { setErroForm('Selecione o vereador que utilizará o tablet.'); return; }
    setErroForm(''); setOcupado(true);
    try {
      const { data } = await api.post(`/dispositivos/${modalVincular.id}/vincular`, { vereadorId: vereadorVincular });
      setSucesso('Tablet vinculado. Novo código de ativação gerado.');
      setModalVincular(null);
      setVereadorVincular('');
      await carregar();
      if (data.codigoAtivacao) setCodigoModal({ dispositivo: data.dispositivo || modalVincular, codigoAtivacao: data.codigoAtivacao });
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível vincular o tablet.'));
    } finally {
      setOcupado(false);
    }
  };

  const copiarCodigo = async () => {
    if (!codigoModal?.codigoAtivacao) return;
    try {
      await navigator.clipboard.writeText(codigoModal.codigoAtivacao);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setCopiado(false);
    }
  };

  const nomeVereador = (d) => d.vereador_nome || (vereadores.find((v) => v.id === d.vereador_id)?.nome_parlamentar) || null;

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Dispositivos e tablets</h1>
          <p>Cadastro, vinculação aos parlamentares, ativação, bloqueio e acompanhamento dos tablets do plenário.</p>
        </div>
        {podeGerenciar ? (
          <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Novo tablet</button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-5">
              <label className="form-label small fw-semibold mb-1">Buscar</label>
              <input className="form-control" placeholder="Nome do tablet ou parlamentar..." value={filtros.texto}
                onChange={(e) => filtrar({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={filtros.situacao} aoMudar={(v) => filtrar({ ...filtros, situacao: v })} placeholder="Todas" opcoes={SITUACOES} />
            </div>
            <div className="col-md-1 d-grid">
              <button type="button" className="btn btn-outline-secondary" title="Atualizar" onClick={carregar}><i className="bi bi-arrow-clockwise" /></button>
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !itens.length ? <div className="p-4"><Carregando texto="Carregando dispositivos..." /></div> : null}
          {!carregando && itens.length === 0 ? (
            <Vazio icone="bi-tablet-landscape" titulo="Nenhum tablet encontrado">
              {podeGerenciar ? 'Clique em “Novo tablet” para cadastrar o primeiro dispositivo.' : 'Ajuste os filtros de busca.'}
            </Vazio>
          ) : null}
          {itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Tablet</th>
                  <th>Parlamentar vinculado</th>
                  <th>Situação</th>
                  <th>Ativação / conexão</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((d) => {
                  const nomeV = nomeVereador(d);
                  return (
                    <tr key={d.id}>
                      <td>
                        <div className="fw-semibold small"><i className="bi bi-tablet-landscape me-1 texto-suave" />{d.nome}</div>
                        {d.descricao ? <div className="small texto-suave">{d.descricao}</div> : null}
                        <div className="small texto-suave">
                          {d.versao_app ? `App ${d.versao_app}` : 'Versão não informada'}
                          {d.ultimo_ip ? ` · IP ${d.ultimo_ip}` : ''}
                        </div>
                      </td>
                      <td className="small">
                        {nomeV ? (
                          <Pessoa nome={nomeV} sub={d.vereador_situacao ? rotulo('vereadorSituacao', d.vereador_situacao) : undefined} fotoUrl={d.vereador_foto_url} />
                        ) : <span className="texto-suave">Sem vínculo</span>}
                      </td>
                      <td>
                        <StatusBadge valor={d.situacao} rotulo={rotulo('dispositivoSituacao', d.situacao)} />
                        {d.situacao === 'pendente' ? (
                          <div className="small texto-suave mt-1">
                            {d.tem_codigo_pendente
                              ? `Código válido até ${formatarDataHora(d.codigo_ativacao_expira_em)}`
                              : d.vereador_id ? 'Código expirado — regenere para ativar' : 'Vincule um parlamentar para gerar o código'}
                          </div>
                        ) : null}
                      </td>
                      <td className="small">
                        <div>Ativado em: {formatarDataHora(d.ativado_em)}</div>
                        <div>Última conexão: {formatarDataHora(d.ultima_conexao_em)}</div>
                      </td>
                      <td className="text-end">
                        {podeGerenciar ? (
                          <div className="d-flex gap-1 justify-content-end flex-wrap">
                            <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado} title="Editar" onClick={() => abrirEdicao(d)}>
                              <i className="bi bi-pencil" />
                            </button>
                            {d.situacao === 'pendente' ? (
                              <>
                                <button type="button" className="btn btn-sm btn-outline-sigep" disabled={ocupado} title="Vincular parlamentar"
                                  onClick={() => { setErroForm(''); setVereadorVincular(d.vereador_id || ''); setModalVincular(d); }}>
                                  <i className="bi bi-person-plus" />
                                </button>
                                {d.vereador_id ? (
                                  <button type="button" className="btn btn-sm btn-outline-secondary" disabled={ocupado} title="Gerar novo código de ativação" onClick={() => regenerar(d)}>
                                    <i className="bi bi-arrow-repeat" />
                                  </button>
                                ) : null}
                              </>
                            ) : null}
                            {d.situacao === 'ativo' ? (
                              <button type="button" className="btn btn-sm btn-outline-warning" disabled={ocupado} title="Bloquear tablet" onClick={() => bloquear(d)}>
                                <i className="bi bi-lock" />
                              </button>
                            ) : null}
                            {d.situacao === 'bloqueado' ? (
                              <button type="button" className="btn btn-sm btn-outline-success" disabled={ocupado} title="Desbloquear tablet" onClick={() => desbloquear(d)}>
                                <i className="bi bi-unlock" />
                              </button>
                            ) : null}
                            {d.vereador_id && d.situacao !== 'pendente' ? (
                              <button type="button" className="btn btn-sm btn-outline-warning" disabled={ocupado} title="Desvincular parlamentar" onClick={() => desvincular(d)}>
                                <i className="bi bi-person-x" />
                              </button>
                            ) : null}
                            <button type="button" className="btn btn-sm btn-outline-danger" disabled={ocupado} title="Excluir" onClick={() => excluir(d)}>
                              <i className="bi bi-trash" />
                            </button>
                          </div>
                        ) : <span className="small texto-suave">Somente leitura</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>

      {/* CADASTRO / EDIÇÃO */}
      <ModalBase
        aberto={modal}
        titulo={editando ? `Editar tablet — ${editando.nome}` : 'Novo tablet'}
        aoFechar={() => setModal(false)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-dispositivo" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Salvando...' : editando ? 'Salvar alterações' : 'Cadastrar tablet'}</button>
          </>
        )}
      >
        <form id="form-dispositivo" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <Campo rotulo="Identificação do tablet" obrigatorio dica="Ex.: Tablet 01 — Plenário.">
            <input className="form-control" maxLength={120} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} />
          </Campo>
          <Campo rotulo="Descrição (opcional)">
            <textarea className="form-control" rows="2" maxLength={500} value={form.descricao} onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))} />
          </Campo>
          {!editando ? (
            <Campo rotulo="Parlamentar vinculado (opcional)" dica="Um parlamentar pode possuir apenas um tablet. A vinculação também pode ser feita depois.">
              <SelectIcone valor={form.vereadorId} aoMudar={(v) => setForm((f) => ({ ...f, vereadorId: v }))} placeholder="Definir depois"
                opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
            </Campo>
          ) : null}
          {!editando ? (
            <div className="alert alert-info py-2 small mb-0">
              O tablet é cadastrado como <strong>pendente</strong> e um código de ativação (válido por 7 dias) é exibido uma única vez.
              No tablet, abra <code>/tablet</code>, informe o código e siga a ativação.
            </div>
          ) : null}
        </form>
      </ModalBase>

      {/* VINCULAR PARLAMENTAR */}
      <ModalBase
        aberto={Boolean(modalVincular)}
        titulo={modalVincular ? `Vincular parlamentar — ${modalVincular.nome}` : 'Vincular parlamentar'}
        aoFechar={() => setModalVincular(null)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModalVincular(null)}>Cancelar</button>
            <button type="submit" form="form-vincular-dispositivo" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Vinculando...' : 'Vincular e gerar código'}</button>
          </>
        )}
      >
        <form id="form-vincular-dispositivo" onSubmit={confirmarVincular}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <Campo rotulo="Vereador" obrigatorio>
            <SelectIcone valor={vereadorVincular} aoMudar={setVereadorVincular} placeholder="Selecione..."
              opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
          </Campo>
          <div className="alert alert-warning py-2 small mb-0">
            A vinculação gera um novo código de ativação e exige que o tablet refaça a ativação com o parlamentar selecionado.
          </div>
        </form>
      </ModalBase>

      {/* CÓDIGO DE ATIVAÇÃO */}
      <ModalBase
        aberto={Boolean(codigoModal)}
        titulo="Código de ativação do tablet"
        aoFechar={() => setCodigoModal(null)}
        tamanho="md"
        rodape={<button type="button" className="btn btn-sigep" onClick={() => setCodigoModal(null)}>Concluir</button>}
      >
        {codigoModal ? (
          <>
            <p className="small texto-suave">
              Tablet: <strong>{codigoModal.dispositivo?.nome}</strong>
              {codigoModal.dispositivo?.vereador_nome ? <> · Parlamentar: <strong>{codigoModal.dispositivo.vereador_nome}</strong></> : null}
            </p>
            <div className="border rounded-3 p-3 text-center bg-light mb-3">
              <div className="small texto-suave fw-semibold mb-1">CÓDIGO DE ATIVAÇÃO</div>
              <div className="mono fw-bold" style={{ fontSize: '1.35rem', letterSpacing: '.12em', userSelect: 'all', wordBreak: 'break-all' }}>
                {codigoModal.codigoAtivacao}
              </div>
            </div>
            <div className="d-flex gap-2 mb-3">
              <button type="button" className="btn btn-outline-sigep" onClick={copiarCodigo}>
                <i className={`bi ${copiado ? 'bi-check2' : 'bi-clipboard'} me-1`} /> {copiado ? 'Copiado!' : 'Copiar código'}
              </button>
              <a href="/tablet" target="_blank" rel="noreferrer" className="btn btn-outline-secondary"><i className="bi bi-tablet me-1" /> Abrir tela do tablet</a>
            </div>
            <div className="alert alert-warning py-2 small mb-0">
              <i className="bi bi-exclamation-triangle me-1" />Por segurança, o código é armazenado apenas como hash e não poderá ser exibido novamente. Ele expira em 7 dias.
              Se perder o código, gere um novo.
            </div>
          </>
        ) : null}
      </ModalBase>
    </div>
  );
}
