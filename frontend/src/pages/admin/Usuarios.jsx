import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora } from '../../utils/format.js';
import { Carregando, Paginacao, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const FORM_VAZIO = {
  nome: '', email: '', senha: '', ativo: true, deveTrocarSenha: true, perfis: [], vereadorId: '',
};

function AvatarUsuario({ nome }) {
  const iniciais = String(nome || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  return (
    <span className="avatar" aria-hidden="true" style={{ background: '#e8eef7', color: '#1a4f8a', fontWeight: 700 }}>
      {iniciais}
    </span>
  );
}

export default function Usuarios() {
  const { usuario: usuarioAtual, temPermissao } = useAuth();
  const podeGerenciar = temPermissao('usuarios.gerenciar');

  const [lista, setLista] = useState({ itens: [], total: 0, totalPaginas: 1 });
  const [filtros, setFiltros] = useState({ texto: '', ativo: '', perfilId: '' });
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const debounce = useRef(null);

  const [perfis, setPerfis] = useState([]);
  const [vereadores, setVereadores] = useState([]);

  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [erroForm, setErroForm] = useState('');

  const [senhaModal, setSenhaModal] = useState(null); // usuário alvo
  const [novaSenha, setNovaSenha] = useState('');
  const [erroSenha, setErroSenha] = useState('');

  const [resultadoSenha, setResultadoSenha] = useState(null); // { senhaTemporaria, usuario }
  const [copiado, setCopiado] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = { pagina, limite: 15 };
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      if (filtros.ativo !== '') params.ativo = filtros.ativo;
      if (filtros.perfilId) params.perfilId = filtros.perfilId;
      const { data } = await api.get('/usuarios', { params });
      setLista({ itens: data.itens || [], total: data.total || 0, totalPaginas: data.totalPaginas || 1 });
      setErro('');
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar os usuários.'));
    } finally {
      setCarregando(false);
    }
  }, [pagina, filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    Promise.all([
      api.get('/perfis').catch(() => ({ data: { itens: [] } })),
      temPermissao('vereadores.ver') ? api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })) : Promise.resolve({ data: { itens: [] } }),
    ]).then(([rp, rv]) => {
      setPerfis(rp.data.itens || []);
      setVereadores(rv.data.itens || []);
    });
  }, [temPermissao]);

  const filtrar = (novo) => {
    setFiltros(novo);
    setPagina(1);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const abrirNovo = () => {
    setEditando(null);
    setForm({ ...FORM_VAZIO, perfis: [] });
    setErroForm('');
    setModal(true);
  };

  const abrirEdicao = (u) => {
    setEditando(u);
    setForm({
      nome: u.nome || '', email: u.email || '', senha: '', ativo: Boolean(u.ativo),
      deveTrocarSenha: Boolean(u.deve_trocar_senha),
      perfis: (u.perfis || []).map((p) => p.id),
      vereadorId: u.vereador_id || '',
    });
    setErroForm('');
    setModal(true);
  };

  const alternarPerfil = (id) => {
    setForm((f) => ({
      ...f,
      perfis: f.perfis.includes(id) ? f.perfis.filter((x) => x !== id) : [...f.perfis, id],
    }));
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (form.nome.trim().length < 3) { setErroForm('Informe o nome do usuário.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) { setErroForm('Informe um e-mail válido.'); return; }
    if (!form.perfis.length) { setErroForm('Selecione ao menos um perfil.'); return; }
    if (!editando && form.senha.length < 8) { setErroForm('A senha deve ter pelo menos 8 caracteres e não pode ser previsível.'); return; }
    setOcupado(true);
    try {
      if (editando) {
        await api.put(`/usuarios/${editando.id}`, {
          nome: form.nome.trim(), email: form.email.trim(), ativo: form.ativo,
          deveTrocarSenha: form.deveTrocarSenha, perfis: form.perfis, vereadorId: form.vereadorId || null,
        });
        setSucesso('Usuário atualizado.');
      } else {
        await api.post('/usuarios', {
          nome: form.nome.trim(), email: form.email.trim(), senha: form.senha,
          ativo: form.ativo, deveTrocarSenha: form.deveTrocarSenha, perfis: form.perfis,
          vereadorId: form.vereadorId || undefined,
        });
        setSucesso('Usuário cadastrado.');
      }
      setModal(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar o usuário.'));
    } finally {
      setOcupado(false);
    }
  };

  const excluir = async (u) => {
    if (!window.confirm(`Excluir o usuário ${u.nome} (${u.email})? As sessões autenticadas serão revogadas.`)) return;
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await api.delete(`/usuarios/${u.id}`);
      setSucesso('Usuário excluído.');
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir o usuário.'));
    } finally {
      setOcupado(false);
    }
  };

  const abrirRedefinir = (u) => {
    setSenhaModal(u);
    setNovaSenha('');
    setErroSenha('');
  };

  const confirmarRedefinir = async (e) => {
    e.preventDefault();
    if (!senhaModal) return;
    if (novaSenha && novaSenha.length < 8) { setErroSenha('A nova senha deve ter pelo menos 8 caracteres.'); return; }
    setErroSenha(''); setOcupado(true);
    try {
      const { data } = await api.post(`/usuarios/${senhaModal.id}/redefinir-senha`, novaSenha ? { novaSenha } : {});
      setResultadoSenha({ senhaTemporaria: data.senhaTemporaria, usuario: senhaModal });
      setSenhaModal(null);
      setNovaSenha('');
      await carregar();
    } catch (err) {
      setErroSenha(mensagemErro(err, 'Não foi possível redefinir a senha.'));
    } finally {
      setOcupado(false);
    }
  };

  const copiarSenha = async () => {
    if (!resultadoSenha?.senhaTemporaria) return;
    try {
      await navigator.clipboard.writeText(resultadoSenha.senhaTemporaria);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch { setCopiado(false); }
  };

  const usuarioEhSuperadminAtual = Boolean(usuarioAtual?.superadmin);
  const usuariosDisponiveis = useMemo(() => perfis.map((p) => ({
    ...p,
    bloqueadoParaMim: Boolean(p.superadmin && !usuarioEhSuperadminAtual),
  })), [perfis, usuarioEhSuperadminAtual]);

  const estaBloqueado = (u) => u.bloqueado_ate && new Date(u.bloqueado_ate) > new Date();

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Usuários</h1>
          <p>Contas de acesso ao sistema administrativo e vínculo com parlamentares para o acesso parlamentar.</p>
        </div>
        {podeGerenciar ? (
          <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-person-plus me-1" /> Novo usuário</button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Buscar</label>
              <input className="form-control" placeholder="Nome ou e-mail..." value={filtros.texto} onChange={(e) => filtrar({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={filtros.ativo} aoMudar={(v) => filtrar({ ...filtros, ativo: v })} placeholder="Todos"
                opcoes={[{ valor: 'true', rotulo: 'Ativos' }, { valor: 'false', rotulo: 'Inativos' }]} />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Perfil</label>
              <SelectIcone valor={filtros.perfilId} aoMudar={(v) => filtrar({ ...filtros, perfilId: v })} placeholder="Todos"
                opcoes={perfis.map((p) => ({ valor: p.id, rotulo: p.nome }))} />
            </div>
            <div className="col-md-1 d-grid">
              <button type="button" className="btn btn-outline-secondary" title="Atualizar" onClick={carregar}><i className="bi bi-arrow-clockwise" /></button>
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !lista.itens.length ? <div className="p-4"><Carregando texto="Carregando usuários..." /></div> : null}
          {!carregando && lista.itens.length === 0 ? (
            <Vazio icone="bi-person-badge" titulo="Nenhum usuário encontrado">
              {podeGerenciar ? 'Clique em “Novo usuário” para cadastrar.' : 'Ajuste os filtros de busca.'}
            </Vazio>
          ) : null}
          {lista.itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Perfis</th>
                  <th>Situação</th>
                  <th>Último login</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {lista.itens.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="pessoa">
                        <AvatarUsuario nome={u.nome} />
                        <div className="texto-quebra">
                          <div className="pessoa-nome">{u.nome}{u.id === usuarioAtual?.id ? <span className="etiqueta etiqueta-info ms-2">você</span> : null}</div>
                          <div className="pessoa-sub">{u.email}</div>
                          {u.vereador_nome ? <div className="pessoa-sub"><i className="bi bi-person-badge me-1" />Vereador: {u.vereador_nome}</div> : null}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        {(u.perfis || []).map((p) => (
                          <span key={p.id} className={`etiqueta ${p.superadmin ? 'etiqueta-escura' : 'etiqueta-info'}`}>{p.nome}</span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <span className={`etiqueta ${u.ativo ? 'etiqueta-sucesso' : 'etiqueta-neutra'}`}>{u.ativo ? 'Ativo' : 'Inativo'}</span>
                      {estaBloqueado(u) ? <div className="small text-danger mt-1"><i className="bi bi-lock me-1" />Bloqueado até {formatarDataHora(u.bloqueado_ate)}</div> : null}
                      {u.deve_trocar_senha ? <div className="small texto-suave mt-1">Deve trocar a senha no próximo acesso</div> : null}
                    </td>
                    <td className="small">{formatarDataHora(u.ultimo_login_em)}</td>
                    <td className="text-end">
                      {podeGerenciar ? (
                        <div className="d-flex gap-1 justify-content-end flex-wrap">
                          <button type="button" className="btn btn-sm btn-outline-secondary" title="Editar" disabled={ocupado} onClick={() => abrirEdicao(u)}>
                            <i className="bi bi-pencil" />
                          </button>
                          <button type="button" className="btn btn-sm btn-outline-warning" title="Redefinir senha" disabled={ocupado} onClick={() => abrirRedefinir(u)}>
                            <i className="bi bi-key" />
                          </button>
                          {u.id !== usuarioAtual?.id ? (
                            <button type="button" className="btn btn-sm btn-outline-danger" title="Excluir" disabled={ocupado} onClick={() => excluir(u)}>
                              <i className="bi bi-trash" />
                            </button>
                          ) : null}
                        </div>
                      ) : <span className="small texto-suave">Somente leitura</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
      <Paginacao page={pagina} totalPaginas={lista.totalPaginas} aoMudar={setPagina} total={lista.total} limite={15} />

      {/* CADASTRO / EDIÇÃO */}
      <ModalBase
        aberto={modal}
        titulo={editando ? `Editar usuário — ${editando.nome}` : 'Novo usuário'}
        aoFechar={() => setModal(false)}
        bloqueado={ocupado}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-usuario" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Salvando...' : editando ? 'Salvar alterações' : 'Cadastrar usuário'}</button>
          </>
        )}
      >
        <form id="form-usuario" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Nome completo" className="col-md-7" obrigatorio>
              <input className="form-control" maxLength={200} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} />
            </Campo>
            <Campo rotulo="E-mail" className="col-md-5" obrigatorio>
              <input type="email" className="form-control" maxLength={200} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            </Campo>
            {!editando ? (
              <Campo rotulo="Senha inicial" className="col-md-6" obrigatorio dica="Mínimo 8 caracteres; não pode conter o e-mail nem ser previsível.">
                <input type="password" className="form-control" autoComplete="new-password" maxLength={128} value={form.senha}
                  onChange={(e) => setForm((f) => ({ ...f, senha: e.target.value }))} />
              </Campo>
            ) : null}
            <Campo rotulo="Vereador vinculado (opcional)" className={editando ? 'col-md-6' : 'col-md-6'} dica="Usado para o acesso parlamentar por e-mail e senha.">
              <SelectIcone valor={form.vereadorId} aoMudar={(v) => setForm((f) => ({ ...f, vereadorId: v }))} placeholder="Nenhum"
                opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
            </Campo>
            <div className="col-12">
              <div className="fw-semibold small mb-2">Perfis de acesso <span className="text-danger">*</span></div>
              <div className="row g-1">
                {usuariosDisponiveis.map((p) => (
                  <div className="col-md-6" key={p.id}>
                    <div className="form-check border rounded-2 px-2 py-1">
                      <input className="form-check-input ms-0 me-2" type="checkbox" id={`perfil-${p.id}`}
                        checked={form.perfis.includes(p.id)} disabled={p.bloqueadoParaMim}
                        onChange={() => alternarPerfil(p.id)} />
                      <label htmlFor={`perfil-${p.id}`} className="form-check-label small">
                        {p.nome}{p.superadmin ? <span className="etiqueta etiqueta-escura ms-1">irrestrito</span> : null}
                        {p.bloqueadoParaMim ? <span className="d-block texto-suave" style={{ fontSize: '.7rem' }}>Somente superadministrador pode atribuir</span> : null}
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="col-md-6">
              <div className="form-check form-switch mt-2">
                <input className="form-check-input" type="checkbox" role="switch" id="usuario-ativo" checked={form.ativo}
                  onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} />
                <label className="form-check-label small" htmlFor="usuario-ativo">Usuário ativo</label>
              </div>
            </div>
            <div className="col-md-6">
              <div className="form-check form-switch mt-2">
                <input className="form-check-input" type="checkbox" role="switch" id="usuario-trocar" checked={form.deveTrocarSenha}
                  onChange={(e) => setForm((f) => ({ ...f, deveTrocarSenha: e.target.checked }))} />
                <label className="form-check-label small" htmlFor="usuario-trocar">Exigir troca de senha no próximo login</label>
              </div>
            </div>
          </div>
        </form>
      </ModalBase>

      {/* REDEFINIR SENHA */}
      <ModalBase
        aberto={Boolean(senhaModal)}
        titulo={senhaModal ? `Redefinir senha — ${senhaModal.nome}` : 'Redefinir senha'}
        aoFechar={() => setSenhaModal(null)}
        bloqueado={ocupado}
        tamanho="md"
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setSenhaModal(null)}>Cancelar</button>
            <button type="submit" form="form-redefinir-senha" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Redefinindo...' : 'Redefinir senha'}</button>
          </>
        )}
      >
        <form id="form-redefinir-senha" onSubmit={confirmarRedefinir}>
          <Feedback erro={erroSenha} aoFecharErro={() => setErroSenha('')} />
          <div className="alert alert-warning py-2 small">
            As sessões abertas do usuário serão revogadas e ele deverá trocar a senha no próximo acesso.
          </div>
          <Campo rotulo="Nova senha (opcional)" dica="Se deixar em branco, o sistema gera uma senha temporária forte. Mínimo de 8 caracteres.">
            <input type="text" className="form-control mono" autoComplete="off" maxLength={128} value={novaSenha} onChange={(e) => setNovaSenha(e.target.value)} placeholder="Gerar automaticamente" />
          </Campo>
        </form>
      </ModalBase>

      {/* SENHA TEMPORÁRIA GERADA */}
      <ModalBase
        aberto={Boolean(resultadoSenha)}
        titulo="Senha redefinida"
        aoFechar={() => setResultadoSenha(null)}
        tamanho="md"
        rodape={<button type="button" className="btn btn-sigep" onClick={() => setResultadoSenha(null)}>Concluir</button>}
      >
        {resultadoSenha ? (
          <>
            <p className="small">
              Usuário: <strong>{resultadoSenha.usuario.nome}</strong> ({resultadoSenha.usuario.email})
            </p>
            <div className="border rounded-3 p-3 text-center bg-light mb-3">
              <div className="small texto-suave fw-semibold mb-1">SENHA TEMPORÁRIA</div>
              <div className="mono fw-bold h5 mb-0" style={{ userSelect: 'all', wordBreak: 'break-all' }}>{resultadoSenha.senhaTemporaria}</div>
            </div>
            <div className="d-flex gap-2 mb-3">
              <button type="button" className="btn btn-outline-sigep" onClick={copiarSenha}>
                <i className={`bi ${copiado ? 'bi-check2' : 'bi-clipboard'} me-1`} /> {copiado ? 'Copiado!' : 'Copiar senha'}
              </button>
            </div>
            <div className="alert alert-warning py-2 small mb-0">
              <i className="bi bi-exclamation-triangle me-1" />Entregue a senha ao usuário por canal seguro. No primeiro acesso ele deverá definir uma nova senha.
            </div>
          </>
        ) : null}
      </ModalBase>
    </div>
  );
}
