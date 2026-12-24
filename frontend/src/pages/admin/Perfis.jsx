import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarDataHora } from '../../utils/format.js';
import { Carregando, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase } from '../../components/Ui.jsx';

const MODULOS = {
  dashboard: 'Dashboard',
  vereadores: 'Vereadores',
  partidos: 'Partidos',
  legislaturas: 'Legislaturas',
  mesa: 'Mesa Diretora',
  usuarios: 'Usuários',
  perfis: 'Perfis e permissões',
  sessoes: 'Sessões e presença',
  materias: 'Matérias legislativas',
  pauta: 'Pauta',
  votacoes: 'Votações',
  discursos: 'Discursos e apartes',
  dispositivos: 'Dispositivos / tablets',
  tablet: 'Tablet do vereador',
  painel: 'Telão e painel',
  arquivos: 'Arquivos e uploads',
  relatorios: 'Relatórios',
  auditoria: 'Auditoria',
  configuracoes: 'Configurações',
  notificacoes: 'Notificações',
  sistema: 'Sistema',
};

const FORM_VAZIO = { nome: '', descricao: '', superadmin: false, permissoes: [] };

export default function Perfis() {
  const { usuario: usuarioAtual, temPermissao } = useAuth();
  const podeGerenciar = temPermissao('perfis.gerenciar');
  const podeVer = temPermissao('perfis.ver', 'usuarios.ver');

  const [itens, setItens] = useState([]);
  const [catalogo, setCatalogo] = useState({ permissoes: [], grupos: {} });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [erroForm, setErroForm] = useState('');
  const [buscaPerm, setBuscaPerm] = useState('');

  const [detalhe, setDetalhe] = useState(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { data } = await api.get('/perfis');
      setItens(data.itens || []);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar os perfis.'));
    } finally {
      setCarregando(false);
    }
  }, []);

  const carregarCatalogo = useCallback(async () => {
    try {
      const { data } = await api.get('/permissoes');
      setCatalogo(data.itens || { permissoes: [], grupos: {} });
    } catch {
      setCatalogo({ permissoes: [], grupos: {} });
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { if (podeGerenciar) carregarCatalogo(); }, [podeGerenciar, carregarCatalogo]);

  const grupos = useMemo(() => {
    const termo = buscaPerm.trim().toLowerCase();
    const base = catalogo.grupos || {};
    return Object.entries(base)
      .map(([modulo, perms]) => ({
        modulo,
        nome: MODULOS[modulo] || modulo,
        perms: (perms || []).filter((p) => !termo
          || String(p.chave).toLowerCase().includes(termo)
          || String(p.descricao).toLowerCase().includes(termo)),
      }))
      .filter((g) => g.perms.length > 0)
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [catalogo, buscaPerm]);

  const abrirNovo = () => {
    setEditando(null);
    setForm({ ...FORM_VAZIO, permissoes: [] });
    setErroForm('');
    setBuscaPerm('');
    setModal(true);
  };

  const abrirEdicao = (p) => {
    setEditando(p);
    setForm({
      nome: p.nome || '',
      descricao: p.descricao || '',
      superadmin: Boolean(p.superadmin),
      permissoes: [...(p.permissoes || [])],
    });
    setErroForm('');
    setBuscaPerm('');
    setModal(true);
  };

  const alternarPermissao = (chave) => {
    setForm((f) => ({
      ...f,
      permissoes: f.permissoes.includes(chave) ? f.permissoes.filter((x) => x !== chave) : [...f.permissoes, chave],
    }));
  };

  const alternarModulo = (perms) => {
    const chaves = perms.map((p) => p.chave);
    setForm((f) => {
      const todas = chaves.every((c) => f.permissoes.includes(c));
      if (todas) return { ...f, permissoes: f.permissoes.filter((c) => !chaves.includes(c)) };
      return { ...f, permissoes: [...new Set([...f.permissoes, ...chaves])] };
    });
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (form.nome.trim().length < 2) { setErroForm('Informe o nome do perfil.'); return; }
    if (!form.superadmin && form.permissoes.length === 0) { setErroForm('Selecione ao menos uma permissão (ou marque acesso irrestrito de superadministrador).'); return; }
    setOcupado(true);
    try {
      const payload = {
        nome: form.nome.trim(),
        descricao: form.descricao.trim() || null,
        superadmin: form.superadmin,
        permissoes: form.permissoes,
      };
      if (editando) {
        await api.put(`/perfis/${editando.id}`, payload);
        setSucesso('Perfil atualizado.');
      } else {
        await api.post('/perfis', payload);
        setSucesso('Perfil cadastrado.');
      }
      setModal(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar o perfil.'));
    } finally {
      setOcupado(false);
    }
  };

  const excluir = async (p) => {
    if (!window.confirm(`Excluir o perfil “${p.nome}”? Perfis em uso ou do sistema não podem ser excluídos.`)) return;
    setErro(''); setSucesso(''); setOcupado(true);
    try {
      await api.delete(`/perfis/${p.id}`);
      setSucesso('Perfil excluído.');
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir o perfil.'));
    } finally {
      setOcupado(false);
    }
  };

  const abrirDetalhe = async (p) => {
    // Busca o perfil individual para garantir dados atualizados (o catálogo local já traz as chaves)
    setDetalhe({ ...p, _carregando: true });
    try {
      const { data } = await api.get(`/perfis/${p.id}`);
      setDetalhe(data);
    } catch {
      setDetalhe(p);
    }
  };

  const permissoesDetalhe = useMemo(() => {
    if (!detalhe?.permissoes) return [];
    const mapa = new Map((catalogo.permissoes || []).map((p) => [p.chave, p]));
    return detalhe.permissoes
      .map((chave) => mapa.get(chave) || { chave, modulo: chave.split('.')[0], descricao: '' })
      .sort((a, b) => String(a.modulo).localeCompare(String(b.modulo)) || String(a.chave).localeCompare(String(b.chave)));
  }, [detalhe, catalogo]);

  if (!podeVer) {
    return (
      <div className="sigep-card"><div className="sigep-card-body"><Vazio icone="bi-shield-lock" titulo="Acesso restrito">Você não possui permissão para consultar perfis.</Vazio></div></div>
    );
  }

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Perfis e permissões</h1>
          <p>Defina o que cada perfil pode fazer. As permissões são verificadas no backend a cada operação.</p>
        </div>
        {podeGerenciar ? (
          <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Novo perfil</button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !itens.length ? <div className="p-4"><Carregando texto="Carregando perfis..." /></div> : null}
          {!carregando && itens.length === 0 ? <Vazio icone="bi-shield-lock" titulo="Nenhum perfil cadastrado" /> : null}
          {itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Perfil</th>
                  <th className="text-center">Permissões</th>
                  <th className="text-center">Usuários</th>
                  <th>Tipo</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="fw-semibold">{p.nome}</div>
                      {p.descricao ? <div className="small texto-suave">{p.descricao}</div> : null}
                    </td>
                    <td className="text-center">
                      {p.superadmin ? <span className="etiqueta etiqueta-escura">todas</span> : <span className="fw-semibold">{p.permissoes?.length ?? 0}</span>}
                    </td>
                    <td className="text-center">{p.total_usuarios ?? 0}</td>
                    <td>
                      {p.sistema ? <span className="etiqueta etiqueta-info">Padrão do sistema</span> : <span className="etiqueta etiqueta-neutra">Personalizado</span>}
                      {p.superadmin ? <span className="etiqueta etiqueta-escura ms-1">Superadmin</span> : null}
                    </td>
                    <td className="text-end">
                      <div className="d-flex gap-1 justify-content-end flex-wrap">
                        <button type="button" className="btn btn-sm btn-outline-sigep" title="Ver permissões" onClick={() => abrirDetalhe(p)}>
                          <i className="bi bi-eye" />
                        </button>
                        {podeGerenciar ? (
                          <>
                            <button type="button" className="btn btn-sm btn-outline-secondary" title="Editar" disabled={ocupado} onClick={() => abrirEdicao(p)}>
                              <i className="bi bi-pencil" />
                            </button>
                            {!p.sistema ? (
                              <button type="button" className="btn btn-sm btn-outline-danger" title="Excluir" disabled={ocupado} onClick={() => excluir(p)}>
                                <i className="bi bi-trash" />
                              </button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>

      {/* CADASTRO / EDIÇÃO */}
      <ModalBase
        aberto={modal}
        titulo={editando ? `Editar perfil — ${editando.nome}` : 'Novo perfil'}
        aoFechar={() => setModal(false)}
        bloqueado={ocupado}
        tamanho="xl"
        rodape={(
          <>
            <span className="me-auto small texto-suave">
              {form.superadmin ? 'Acesso irrestrito: ignora a lista de permissões.' : `${form.permissoes.length} permissão(ões) selecionada(s).`}
            </span>
            <button type="button" className="btn btn-outline-secondary" disabled={ocupado} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-perfil" className="btn btn-sigep" disabled={ocupado}>{ocupado ? 'Salvando...' : editando ? 'Salvar alterações' : 'Cadastrar perfil'}</button>
          </>
        )}
      >
        <form id="form-perfil" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Nome do perfil" className="col-md-5" obrigatorio dica={editando?.sistema ? 'Perfis padrão do sistema não podem ser renomeados.' : undefined}>
              <input className="form-control" maxLength={120} disabled={Boolean(editando?.sistema)} value={form.nome}
                onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} />
            </Campo>
            <Campo rotulo="Descrição" className="col-md-7">
              <input className="form-control" maxLength={300} value={form.descricao} onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))} />
            </Campo>
            {usuarioAtual?.superadmin ? (
              <div className="col-12">
                <div className="form-check form-switch border rounded-3 p-2 ps-5">
                  <input className="form-check-input" type="checkbox" role="switch" id="perfil-superadmin" checked={form.superadmin}
                    onChange={(e) => setForm((f) => ({ ...f, superadmin: e.target.checked }))} />
                  <label className="form-check-label small fw-semibold" htmlFor="perfil-superadmin">
                    Acesso irrestrito de superadministrador
                    <span className="d-block texto-suave fw-normal">Concede todas as permissões, inclusive gerenciar perfis e usuários superadministradores. Use com cautela.</span>
                  </label>
                </div>
              </div>
            ) : null}
          </div>

          {!form.superadmin ? (
            <>
              <div className="d-flex justify-content-between align-items-center gap-2 mt-3 mb-2 flex-wrap">
                <div className="fw-semibold small"><i className="bi bi-key me-1" />Permissões</div>
                <div className="d-flex gap-2 align-items-center">
                  <input className="form-control form-control-sm" style={{ maxWidth: 260 }} placeholder="Filtrar permissões..."
                    value={buscaPerm} onChange={(e) => setBuscaPerm(e.target.value)} />
                  <button type="button" className="btn btn-sm btn-outline-sigep"
                    onClick={() => setForm((f) => ({ ...f, permissoes: (catalogo.permissoes || []).map((p) => p.chave) }))}>
                    Marcar todas
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setForm((f) => ({ ...f, permissoes: [] }))}>
                    Limpar
                  </button>
                </div>
              </div>
              {grupos.length === 0 ? <div className="small texto-suave">Nenhuma permissão encontrada.</div> : (
                <div className="row g-2" style={{ maxHeight: 420, overflowY: 'auto' }}>
                  {grupos.map((g) => {
                    const marcadas = g.perms.filter((p) => form.permissoes.includes(p.chave)).length;
                    const todas = marcadas === g.perms.length;
                    return (
                      <div className="col-md-6" key={g.modulo}>
                        <div className="border rounded-3 p-2 h-100">
                          <div className="d-flex justify-content-between align-items-center mb-1">
                            <div className="fw-semibold small">{g.nome}</div>
                            <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => alternarModulo(g.perms)}>
                              {todas ? 'Desmarcar' : 'Marcar'} ({marcadas}/{g.perms.length})
                            </button>
                          </div>
                          {g.perms.map((p) => (
                            <div className="form-check" key={p.chave}>
                              <input className="form-check-input" type="checkbox" id={`perm-${p.chave}`}
                                checked={form.permissoes.includes(p.chave)} onChange={() => alternarPermissao(p.chave)} />
                              <label htmlFor={`perm-${p.chave}`} className="form-check-label small">
                                <span className="mono" style={{ fontSize: '.72rem' }}>{p.chave}</span>
                                <span className="d-block texto-suave">{p.descricao}</span>
                              </label>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}
        </form>
      </ModalBase>

      {/* DETALHES */}
      <ModalBase
        aberto={Boolean(detalhe)}
        titulo={detalhe ? `Perfil — ${detalhe.nome}` : 'Perfil'}
        aoFechar={() => setDetalhe(null)}
        tamanho="lg"
        rodape={<button type="button" className="btn btn-outline-secondary" onClick={() => setDetalhe(null)}>Fechar</button>}
      >
        {detalhe ? (
          <>
            {detalhe.descricao ? <p className="small">{detalhe.descricao}</p> : null}
            <div className="d-flex gap-2 flex-wrap mb-3 small">
              {detalhe.sistema ? <span className="etiqueta etiqueta-info">Padrão do sistema</span> : <span className="etiqueta etiqueta-neutra">Personalizado</span>}
              {detalhe.superadmin ? <span className="etiqueta etiqueta-escura">Acesso irrestrito (superadmin)</span> : null}
              <span className="texto-suave">Usuários: {detalhe.total_usuarios ?? 0}</span>
              {detalhe.atualizado_em ? <span className="texto-suave">Atualizado em {formatarDataHora(detalhe.atualizado_em)}</span> : null}
            </div>
            {detalhe.superadmin ? (
              <div className="alert alert-info py-2 small">Este perfil possui acesso irrestrito a todas as funcionalidades do sistema.</div>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm tabela-compacta align-middle">
                  <thead><tr><th>Módulo</th><th>Permissão</th><th>Descrição</th></tr></thead>
                  <tbody>
                    {permissoesDetalhe.map((p) => (
                      <tr key={p.chave}>
                        <td className="small">{MODULOS[p.modulo] || p.modulo}</td>
                        <td className="small mono">{p.chave}</td>
                        <td className="small">{p.descricao}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </ModalBase>
    </div>
  );
}
