import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarData, formatarHoraCurta, rotulo } from '../../utils/format.js';
import { Carregando, Paginacao, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone, SimNao } from '../../components/Ui.jsx';

const ABAS = [
  { chave: 'partidos', nome: 'Partidos', icone: 'bi-flag', perms: ['partidos.ver'] },
  { chave: 'legislaturas', nome: 'Legislaturas', icone: 'bi-bank', perms: ['legislaturas.ver'] },
  { chave: 'mesa', nome: 'Mesa Diretora', icone: 'bi-person-badge', perms: ['mesa.ver'] },
  { chave: 'comissoes', nome: 'Comissões', icone: 'bi-people', perms: ['comissoes.ver'] },
  { chave: 'tipos-sessoes', nome: 'Tipos de sessão', icone: 'bi-calendar2-week', perms: ['sessoes.ver'] },
  { chave: 'tipos-materias', nome: 'Tipos de matéria', icone: 'bi-journal-text', perms: ['materias.ver'] },
  { chave: 'tipos-discursos', nome: 'Tipos de discurso', icone: 'bi-mic', perms: ['discursos.ver'] },
];

const CARGOS = [
  { valor: 'presidente', rotulo: 'Presidente' },
  { valor: 'vice_presidente', rotulo: 'Vice-Presidente' },
  { valor: 'primeiro_secretario', rotulo: '1º Secretário' },
  { valor: 'segundo_secretario', rotulo: '2º Secretário' },
  { valor: 'terceiro_secretario', rotulo: '3º Secretário' },
];

const ETAPAS_PADRAO_TEXTO = 'abertura: Abertura\nleitura_ata: Leitura e aprovação da ata\nordem_do_dia: Ordem do dia\ndiscussao: Discussão\nvotacao: Votação\nencerramento: Encerramento';

function hoje() { return new Date().toISOString().slice(0, 10); }

function parseEtapas(texto) {
  return String(texto || '').split('\n').map((l) => l.trim()).filter(Boolean).map((linha) => {
    const i = linha.indexOf(':');
    const chave = i >= 0 ? linha.slice(0, i).trim() : '';
    const nome = i >= 0 ? linha.slice(i + 1).trim() : linha;
    return chave ? { chave, nome } : { nome };
  });
}

export default function Estrutura() {
  const { temPermissao } = useAuth();
  const abasVisiveis = ABAS.filter((a) => temPermissao(...a.perms));
  const [aba, setAba] = useState(abasVisiveis[0]?.chave || 'partidos');
  useEffect(() => {
    if (abasVisiveis.length && !abasVisiveis.some((a) => a.chave === aba)) setAba(abasVisiveis[0].chave);
  }, [abasVisiveis, aba]);

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Estrutura legislativa</h1>
          <p>Partidos, legislaturas, mesa diretora, comissões e tipos usados no plenário.</p>
        </div>
      </div>
      <ul className="nav nav-pills flex-wrap gap-1 mb-3" role="tablist">
        {abasVisiveis.map((a) => (
          <li className="nav-item" key={a.chave}>
            <button type="button" className={`nav-link ${aba === a.chave ? 'active' : ''}`} onClick={() => setAba(a.chave)}>
              <i className={`bi ${a.icone} me-1`} />{a.nome}
            </button>
          </li>
        ))}
      </ul>
      {aba === 'partidos' ? <Partidos /> : null}
      {aba === 'legislaturas' ? <Legislaturas /> : null}
      {aba === 'mesa' ? <Mesa /> : null}
      {aba === 'comissoes' ? <Comissoes /> : null}
      {aba === 'tipos-sessoes' ? <Tipos tabela="tipos-sessoes" titulo="tipo de sessão" podeGerenciar={temPermissao('configuracoes.editar')} /> : null}
      {aba === 'tipos-materias' ? <Tipos tabela="tipos-materias" titulo="tipo de matéria" podeGerenciar={temPermissao('materias.editar')} /> : null}
      {aba === 'tipos-discursos' ? <Tipos tabela="tipos-discursos" titulo="tipo de discurso" podeGerenciar={temPermissao('discursos.gerenciar')} /> : null}
    </div>
  );
}

/* --------------------------------- PARTIDOS -------------------------------- */
function Partidos() {
  const { temPermissao } = useAuth();
  const pode = temPermissao('partidos.gerenciar');
  const [itens, setItens] = useState([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [totalPaginas, setTotalPaginas] = useState(1);
  const [texto, setTexto] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ nome: '', sigla: '', numero: '', cor: '#0b2545', ativo: true });
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { data } = await api.get('/partidos', { params: { pagina, limite: 20, texto: texto.trim() || undefined } });
      setItens(data.itens || []);
      setTotal(data.total || 0);
      setTotalPaginas(data.totalPaginas || 1);
    } catch (e) { setErro(mensagemErro(e, 'Não foi possível carregar os partidos.')); } finally { setCarregando(false); }
  }, [pagina, texto]);

  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => { setEditando(null); setForm({ nome: '', sigla: '', numero: '', cor: '#0b2545', ativo: true }); setErroForm(''); setModal(true); };
  const abrirEdicao = (p) => {
    setEditando(p);
    setForm({ nome: p.nome || '', sigla: p.sigla || '', numero: p.numero ?? '', cor: p.cor || '#0b2545', ativo: p.ativo !== false });
    setErroForm(''); setModal(true);
  };
  const salvar = async (e) => {
    e.preventDefault(); setErroForm('');
    if (!form.nome.trim() || !form.sigla.trim() || !form.numero) { setErroForm('Preencha nome, sigla e número do partido.'); return; }
    setSalvando(true);
    try {
      const payload = { nome: form.nome.trim(), sigla: form.sigla.trim().toUpperCase(), numero: Number(form.numero), cor: form.cor || null, ativo: form.ativo };
      if (editando) await api.put(`/partidos/${editando.id}`, payload); else await api.post('/partidos', payload);
      setSucesso(editando ? 'Partido atualizado.' : 'Partido cadastrado.');
      setModal(false);
      await carregar();
    } catch (err) { setErroForm(mensagemErro(err, 'Não foi possível salvar o partido.')); } finally { setSalvando(false); }
  };
  const excluir = async (p) => {
    if (!window.confirm(`Excluir o partido ${p.sigla}?`)) return;
    setErro(''); setSucesso('');
    try { await api.delete(`/partidos/${p.id}`); setSucesso('Partido excluído.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível excluir o partido.')); }
  };

  return (
    <>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex gap-2 mb-3 flex-wrap align-items-center">
        <input className="form-control form-control-sm" style={{ maxWidth: 280 }} placeholder="Buscar por nome ou sigla..."
          value={texto} onChange={(e) => { setTexto(e.target.value); setPagina(1); }} />
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={carregar}><i className="bi bi-arrow-clockwise" /></button>
        <div className="ms-auto">{pode ? <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Novo partido</button> : null}</div>
      </div>
      <div className="sigep-card"><div className="sigep-card-body p-0 table-responsive">
        {carregando && !itens.length ? <div className="p-4"><Carregando /></div> : null}
        {!carregando && !itens.length ? <Vazio icone="bi-flag" titulo="Nenhum partido cadastrado" /> : null}
        {itens.length ? (
          <table className="table table-hover tabela-compacta align-middle mb-0">
            <thead><tr><th>Número</th><th>Sigla</th><th>Nome</th><th>Cor</th><th className="text-center">Vínculos abertos</th><th>Situação</th><th className="text-end">Ações</th></tr></thead>
            <tbody>
              {itens.map((p) => (
                <tr key={p.id}>
                  <td className="mono">{p.numero}</td>
                  <td><span className="fw-bold">{p.sigla}</span></td>
                  <td>{p.nome}</td>
                  <td>{p.cor ? <span className="d-inline-flex align-items-center gap-2 small"><span className="rounded-circle d-inline-block" style={{ width: 14, height: 14, background: p.cor }} />{p.cor}</span> : <span className="texto-suave">—</span>}</td>
                  <td className="text-center">{p.total_vinculos_abertos ?? 0}</td>
                  <td><span className={`etiqueta ${p.ativo ? 'etiqueta-sucesso' : 'etiqueta-neutra'}`}>{p.ativo ? 'Ativo' : 'Inativo'}</span></td>
                  <td className="text-end">
                    {pode ? (
                      <div className="d-flex gap-1 justify-content-end">
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(p)} title="Editar"><i className="bi bi-pencil" /></button>
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(p)} title="Excluir"><i className="bi bi-trash" /></button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div></div>
      <Paginacao page={pagina} totalPaginas={totalPaginas} aoMudar={setPagina} total={total} limite={20} />
      <ModalBase aberto={modal} titulo={editando ? 'Editar partido' : 'Novo partido'} aoFechar={() => setModal(false)} bloqueado={salvando} tamanho="md"
        rodape={<><button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button><button type="submit" form="form-partido" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar'}</button></>}>
        <form id="form-partido" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Sigla" className="col-md-4" obrigatorio><input className="form-control text-uppercase" maxLength={20} value={form.sigla} onChange={(e) => setForm((f) => ({ ...f, sigla: e.target.value }))} /></Campo>
            <Campo rotulo="Número" className="col-md-4" obrigatorio dica="1 a 99"><input type="number" min="1" max="99" className="form-control" value={form.numero} onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))} /></Campo>
            <Campo rotulo="Cor" className="col-md-4"><input type="color" className="form-control form-control-color" value={form.cor || '#0b2545'} onChange={(e) => setForm((f) => ({ ...f, cor: e.target.value }))} /></Campo>
            <Campo rotulo="Nome do partido" className="col-12" obrigatorio><input className="form-control" maxLength={160} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} /></Campo>
            <div className="col-12"><div className="form-check"><input id="partido-ativo" type="checkbox" className="form-check-input" checked={form.ativo} onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} /><label htmlFor="partido-ativo" className="form-check-label">Partido ativo</label></div></div>
          </div>
        </form>
      </ModalBase>
    </>
  );
}

/* ------------------------------- LEGISLATURAS ------------------------------ */
function Legislaturas() {
  const { temPermissao } = useAuth();
  const pode = temPermissao('legislaturas.gerenciar');
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ numero: '', anoInicio: '', anoFim: '', dataInicio: '', dataFim: '', numeroVagas: '', ativa: false, observacao: '' });
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try { const { data } = await api.get('/legislaturas'); setItens(data.itens || []); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível carregar as legislaturas.')); } finally { setCarregando(false); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => {
    const prox = (itens.reduce((m, l) => Math.max(m, Number(l.numero) || 0), 0) || 0) + 1;
    setEditando(null);
    setForm({ numero: prox, anoInicio: '', anoFim: '', dataInicio: '', dataFim: '', numeroVagas: '', ativa: true, observacao: '' });
    setErroForm(''); setModal(true);
  };
  const abrirEdicao = (l) => {
    setEditando(l);
    setForm({ numero: l.numero, anoInicio: l.ano_inicio, anoFim: l.ano_fim, dataInicio: l.data_inicio ? String(l.data_inicio).slice(0, 10) : '', dataFim: l.data_fim ? String(l.data_fim).slice(0, 10) : '', numeroVagas: l.numero_vagas ?? '', ativa: Boolean(l.ativa), observacao: l.observacao || '' });
    setErroForm(''); setModal(true);
  };
  const salvar = async (e) => {
    e.preventDefault(); setErroForm('');
    if (!form.numero || !form.anoInicio || !form.anoFim) { setErroForm('Informe número e anos de início/fim da legislatura.'); return; }
    setSalvando(true);
    try {
      const payload = {
        numero: Number(form.numero), anoInicio: Number(form.anoInicio), anoFim: Number(form.anoFim),
        dataInicio: form.dataInicio || null, dataFim: form.dataFim || null,
        numeroVagas: form.numeroVagas === '' ? null : Number(form.numeroVagas), ativa: form.ativa, observacao: form.observacao.trim() || null,
      };
      if (editando) await api.put(`/legislaturas/${editando.id}`, payload); else await api.post('/legislaturas', payload);
      setSucesso(editando ? 'Legislatura atualizada.' : 'Legislatura cadastrada.');
      setModal(false); await carregar();
    } catch (err) { setErroForm(mensagemErro(err, 'Não foi possível salvar a legislatura.')); } finally { setSalvando(false); }
  };
  const excluir = async (l) => {
    if (!window.confirm(`Excluir a legislatura ${l.numero}ª (${l.ano_inicio}-${l.ano_fim})?`)) return;
    setErro(''); setSucesso('');
    try { await api.delete(`/legislaturas/${l.id}`); setSucesso('Legislatura excluída.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível excluir a legislatura.')); }
  };

  return (
    <>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex justify-content-end mb-3">
        {pode ? <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Nova legislatura</button> : null}
      </div>
      <div className="sigep-card"><div className="sigep-card-body p-0 table-responsive">
        {carregando && !itens.length ? <div className="p-4"><Carregando /></div> : null}
        {!carregando && !itens.length ? <Vazio icone="bi-bank" titulo="Nenhuma legislatura cadastrada" /> : null}
        {itens.length ? (
          <table className="table table-hover tabela-compacta align-middle mb-0">
            <thead><tr><th>Legislatura</th><th>Período</th><th className="text-center">Vagas</th><th className="text-center">Ocupadas</th><th className="text-center">Sessões</th><th>Situação</th><th className="text-end">Ações</th></tr></thead>
            <tbody>
              {itens.map((l) => (
                <tr key={l.id}>
                  <td><strong>{l.numero}ª Legislatura</strong>{l.observacao ? <div className="small texto-suave">{l.observacao}</div> : null}</td>
                  <td className="small">{l.ano_inicio} – {l.ano_fim}{l.data_inicio ? <div className="texto-suave">{formatarData(l.data_inicio)} a {l.data_fim ? formatarData(l.data_fim) : '—'}</div> : null}</td>
                  <td className="text-center">{l.numero_vagas ?? '—'}</td>
                  <td className="text-center">{l.total_ocupantes ?? 0}</td>
                  <td className="text-center">{l.total_sessoes ?? 0}</td>
                  <td><span className={`etiqueta ${l.ativa ? 'etiqueta-sucesso' : 'etiqueta-neutra'}`}>{l.ativa ? 'Ativa' : 'Inativa'}</span></td>
                  <td className="text-end">{pode ? (
                    <div className="d-flex gap-1 justify-content-end">
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(l)} title="Editar"><i className="bi bi-pencil" /></button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(l)} title="Excluir"><i className="bi bi-trash" /></button>
                    </div>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div></div>
      <ModalBase aberto={modal} titulo={editando ? 'Editar legislatura' : 'Nova legislatura'} aoFechar={() => setModal(false)} bloqueado={salvando} tamanho="md"
        rodape={<><button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button><button type="submit" form="form-legislatura" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar'}</button></>}>
        <form id="form-legislatura" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Número" className="col-md-4" obrigatorio><input type="number" min="1" className="form-control" value={form.numero} onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))} /></Campo>
            <Campo rotulo="Ano de início" className="col-md-4" obrigatorio><input type="number" className="form-control" value={form.anoInicio} onChange={(e) => setForm((f) => ({ ...f, anoInicio: e.target.value }))} /></Campo>
            <Campo rotulo="Ano de fim" className="col-md-4" obrigatorio><input type="number" className="form-control" value={form.anoFim} onChange={(e) => setForm((f) => ({ ...f, anoFim: e.target.value }))} /></Campo>
            <Campo rotulo="Data de início (opcional)" className="col-md-4"><input type="date" className="form-control" value={form.dataInicio} onChange={(e) => setForm((f) => ({ ...f, dataInicio: e.target.value }))} /></Campo>
            <Campo rotulo="Data de fim (opcional)" className="col-md-4"><input type="date" className="form-control" value={form.dataFim} onChange={(e) => setForm((f) => ({ ...f, dataFim: e.target.value }))} /></Campo>
            <Campo rotulo="Número de vagas" className="col-md-4" dica="Usado no cálculo de quórum."><input type="number" min="1" className="form-control" value={form.numeroVagas} onChange={(e) => setForm((f) => ({ ...f, numeroVagas: e.target.value }))} /></Campo>
            <Campo rotulo="Observação" className="col-12"><textarea className="form-control" rows="2" value={form.observacao} onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))} /></Campo>
            <div className="col-12"><div className="form-check"><input id="leg-ativa" type="checkbox" className="form-check-input" checked={form.ativa} onChange={(e) => setForm((f) => ({ ...f, ativa: e.target.checked }))} /><label htmlFor="leg-ativa" className="form-check-label">Legislatura ativa (apenas uma por vez)</label></div></div>
          </div>
        </form>
      </ModalBase>
    </>
  );
}

/* ---------------------------------- MESA ----------------------------------- */
function Mesa() {
  const { temPermissao } = useAuth();
  const pode = temPermissao('mesa.gerenciar');
  const [legislaturas, setLegislaturas] = useState([]);
  const [legFiltro, setLegFiltro] = useState('');
  const [vereadores, setVereadores] = useState([]);
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({ legislaturaId: '', vereadorId: '', cargo: 'presidente', dataInicio: hoje(), observacao: '' });
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    Promise.all([
      api.get('/legislaturas').catch(() => ({ data: { itens: [] } })),
      api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })),
    ]).then(([rl, rv]) => {
      const legs = rl.data.itens || [];
      setLegislaturas(legs);
      setLegFiltro((atual) => atual || String(legs.find((l) => l.ativa)?.id || legs[0]?.id || ''));
      setVereadores(rv.data.itens || []);
    });
  }, []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const { data } = await api.get('/mesa-diretora', { params: legFiltro ? { legislaturaId: legFiltro } : {} });
      setItens(data.itens || []);
    } catch (e) { setErro(mensagemErro(e, 'Não foi possível carregar a mesa diretora.')); } finally { setCarregando(false); }
  }, [legFiltro]);
  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => {
    setForm({ legislaturaId: legFiltro || legislaturas[0]?.id || '', vereadorId: '', cargo: 'presidente', dataInicio: hoje(), observacao: '' });
    setErroForm(''); setModal(true);
  };
  const salvar = async (e) => {
    e.preventDefault(); setErroForm('');
    if (!form.legislaturaId || !form.vereadorId) { setErroForm('Selecione legislatura e parlamentar.'); return; }
    setSalvando(true);
    try {
      await api.post('/mesa-diretora', { legislaturaId: form.legislaturaId, vereadorId: form.vereadorId, cargo: form.cargo, dataInicio: form.dataInicio || undefined, observacao: form.observacao.trim() || undefined });
      setSucesso('Membro empossado na mesa diretora.');
      setModal(false); await carregar();
    } catch (err) { setErroForm(mensagemErro(err, 'Não foi possível empossar o membro.')); } finally { setSalvando(false); }
  };
  const encerrar = async (m) => {
    const dataFim = window.prompt('Data de encerramento (AAAA-MM-DD):', hoje());
    if (dataFim === null) return;
    setErro(''); setSucesso('');
    try { await api.put(`/mesa-diretora/${m.id}`, { dataFim: dataFim.trim() || undefined }); setSucesso('Mandato na mesa encerrado.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e)); }
  };
  const excluir = async (m) => {
    if (!window.confirm(`Remover ${m.nome_parlamentar} da mesa diretora?`)) return;
    setErro(''); setSucesso('');
    try { await api.delete(`/mesa-diretora/${m.id}`); setSucesso('Registro removido.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e)); }
  };

  return (
    <>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex gap-2 mb-3 flex-wrap align-items-end">
        <div style={{ minWidth: 240 }}>
          <label className="form-label small fw-semibold mb-1">Legislatura</label>
          <SelectIcone valor={legFiltro} aoMudar={setLegFiltro} placeholder="Todas"
            opcoes={legislaturas.map((l) => ({ valor: String(l.id), rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})${l.ativa ? ' — ativa' : ''}` }))} />
        </div>
        <div className="ms-auto">{pode ? <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Empossar membro</button> : null}</div>
      </div>
      <div className="sigep-card"><div className="sigep-card-body p-0 table-responsive">
        {carregando && !itens.length ? <div className="p-4"><Carregando /></div> : null}
        {!carregando && !itens.length ? <Vazio icone="bi-person-badge" titulo="Nenhum membro na mesa diretora" /> : null}
        {itens.length ? (
          <table className="table table-hover tabela-compacta align-middle mb-0">
            <thead><tr><th>Cargo</th><th>Parlamentar</th><th>Legislatura</th><th>Posse / encerramento</th><th>Situação</th><th className="text-end">Ações</th></tr></thead>
            <tbody>
              {itens.map((m) => (
                <tr key={m.id}>
                  <td><strong>{rotulo('cargoMesa', m.cargo)}</strong></td>
                  <td>{m.nome_parlamentar}{m.partido_sigla ? <span className="small texto-suave"> · {m.partido_sigla}</span> : null}</td>
                  <td className="small">{m.legislatura_numero}ª ({m.ano_inicio}-{m.ano_fim})</td>
                  <td className="small">{formatarData(m.data_inicio)}{m.data_fim ? ` → ${formatarData(m.data_fim)}` : ''}</td>
                  <td><span className={`etiqueta ${m.data_fim ? 'etiqueta-neutra' : 'etiqueta-sucesso'}`}>{m.data_fim ? 'Encerrado' : 'Em exercício'}</span></td>
                  <td className="text-end">{pode ? (
                    <div className="d-flex gap-1 justify-content-end">
                      {!m.data_fim ? <button type="button" className="btn btn-sm btn-outline-warning" onClick={() => encerrar(m)} title="Encerrar mandato"><i className="bi bi-x-circle" /></button> : null}
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(m)} title="Excluir"><i className="bi bi-trash" /></button>
                    </div>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div></div>
      <ModalBase aberto={modal} titulo="Empossar membro da mesa diretora" aoFechar={() => setModal(false)} bloqueado={salvando} tamanho="md"
        rodape={<><button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button><button type="submit" form="form-mesa" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Empossar'}</button></>}>
        <form id="form-mesa" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <Campo rotulo="Legislatura" obrigatorio>
            <SelectIcone valor={form.legislaturaId} aoMudar={(v) => setForm((f) => ({ ...f, legislaturaId: v }))} placeholder="Selecione..."
              opcoes={legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})${l.ativa ? ' — ativa' : ''}` }))} />
          </Campo>
          <Campo rotulo="Parlamentar" obrigatorio>
            <SelectIcone valor={form.vereadorId} aoMudar={(v) => setForm((f) => ({ ...f, vereadorId: v }))} placeholder="Selecione..."
              opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
          </Campo>
          <div className="row g-2">
            <Campo rotulo="Cargo" className="col-md-6" obrigatorio><SelectIcone valor={form.cargo} aoMudar={(v) => setForm((f) => ({ ...f, cargo: v }))} opcoes={CARGOS} /></Campo>
            <Campo rotulo="Data de posse" className="col-md-6"><input type="date" className="form-control" value={form.dataInicio} onChange={(e) => setForm((f) => ({ ...f, dataInicio: e.target.value }))} /></Campo>
            <Campo rotulo="Observação" className="col-12"><input className="form-control" maxLength={500} value={form.observacao} onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))} /></Campo>
          </div>
        </form>
      </ModalBase>
    </>
  );
}

/* -------------------------------- COMISSÕES -------------------------------- */
function Comissoes() {
  const { temPermissao } = useAuth();
  const pode = temPermissao('comissoes.gerenciar');
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ nome: '', sigla: '', ativo: true });
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try { const { data } = await api.get('/comissoes'); setItens(data.itens || []); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível carregar as comissões.')); } finally { setCarregando(false); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => { setEditando(null); setForm({ nome: '', sigla: '', ativo: true }); setErroForm(''); setModal(true); };
  const abrirEdicao = (c) => { setEditando(c); setForm({ nome: c.nome || '', sigla: c.sigla || '', ativo: c.ativo !== false }); setErroForm(''); setModal(true); };
  const salvar = async (e) => {
    e.preventDefault(); setErroForm('');
    if (!form.nome.trim() || !form.sigla.trim()) { setErroForm('Informe nome e sigla da comissão.'); return; }
    setSalvando(true);
    try {
      const payload = { nome: form.nome.trim(), sigla: form.sigla.trim().toUpperCase(), ativo: form.ativo };
      if (editando) await api.put(`/comissoes/${editando.id}`, payload); else await api.post('/comissoes', payload);
      setSucesso(editando ? 'Comissão atualizada.' : 'Comissão cadastrada.'); setModal(false); await carregar();
    } catch (err) { setErroForm(mensagemErro(err, 'Não foi possível salvar a comissão.')); } finally { setSalvando(false); }
  };
  const excluir = async (c) => {
    if (!window.confirm(`Excluir a comissão ${c.sigla}?`)) return;
    setErro(''); setSucesso('');
    try { await api.delete(`/comissoes/${c.id}`); setSucesso('Comissão excluída.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível excluir a comissão.')); }
  };

  return (
    <>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex justify-content-end mb-3">{pode ? <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Nova comissão</button> : null}</div>
      <div className="sigep-card"><div className="sigep-card-body p-0 table-responsive">
        {carregando && !itens.length ? <div className="p-4"><Carregando /></div> : null}
        {!carregando && !itens.length ? <Vazio icone="bi-people" titulo="Nenhuma comissão cadastrada" /> : null}
        {itens.length ? (
          <table className="table table-hover tabela-compacta align-middle mb-0">
            <thead><tr><th>Sigla</th><th>Nome</th><th className="text-center">Matérias</th><th>Situação</th><th className="text-end">Ações</th></tr></thead>
            <tbody>
              {itens.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.sigla}</strong></td><td>{c.nome}</td><td className="text-center">{c.total_materias ?? 0}</td>
                  <td><span className={`etiqueta ${c.ativo ? 'etiqueta-sucesso' : 'etiqueta-neutra'}`}>{c.ativo ? 'Ativa' : 'Inativa'}</span></td>
                  <td className="text-end">{pode ? (
                    <div className="d-flex gap-1 justify-content-end">
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(c)} title="Editar"><i className="bi bi-pencil" /></button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(c)} title="Excluir"><i className="bi bi-trash" /></button>
                    </div>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div></div>
      <ModalBase aberto={modal} titulo={editando ? 'Editar comissão' : 'Nova comissão'} aoFechar={() => setModal(false)} bloqueado={salvando} tamanho="md"
        rodape={<><button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button><button type="submit" form="form-comissao" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar'}</button></>}>
        <form id="form-comissao" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Sigla" className="col-md-4" obrigatorio><input className="form-control text-uppercase" maxLength={20} value={form.sigla} onChange={(e) => setForm((f) => ({ ...f, sigla: e.target.value }))} /></Campo>
            <Campo rotulo="Nome" className="col-md-8" obrigatorio><input className="form-control" maxLength={160} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} /></Campo>
            <div className="col-12"><div className="form-check"><input id="com-ativa" type="checkbox" className="form-check-input" checked={form.ativo} onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} /><label htmlFor="com-ativa" className="form-check-label">Comissão ativa</label></div></div>
          </div>
        </form>
      </ModalBase>
    </>
  );
}

/* ----------------------------- TIPOS (GENÉRICO) ---------------------------- */
function Tipos({ tabela, titulo, podeGerenciar }) {
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ nome: '', sigla: '', ativo: true, etapasTexto: ETAPAS_PADRAO_TEXTO, slug: '', tempoPadraoSeg: '600', tempoMaxSeg: '' });
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try { const { data } = await api.get(`/${tabela}`, { params: { incluirInativos: true } }); setItens(data.itens || []); }
    catch (e) { setErro(mensagemErro(e, `Não foi possível carregar os tipos.`)); } finally { setCarregando(false); }
  }, [tabela]);
  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => {
    setEditando(null);
    setForm({ nome: '', sigla: '', ativo: true, etapasTexto: ETAPAS_PADRAO_TEXTO, slug: '', tempoPadraoSeg: '600', tempoMaxSeg: '' });
    setErroForm(''); setModal(true);
  };
  const abrirEdicao = (t) => {
    setEditando(t);
    setForm({
      nome: t.nome || '', sigla: t.sigla || t.slug || '', ativo: t.ativo !== false,
      etapasTexto: Array.isArray(t.etapas) ? t.etapas.map((e) => (e.chave ? `${e.chave}: ${e.nome}` : e.nome)).join('\n') : ETAPAS_PADRAO_TEXTO,
      slug: t.slug || '', tempoPadraoSeg: String(t.tempo_padrao_seg ?? 600), tempoMaxSeg: t.tempo_max_seg != null ? String(t.tempo_max_seg) : '',
    });
    setErroForm(''); setModal(true);
  };
  const salvar = async (e) => {
    e.preventDefault(); setErroForm('');
    if (form.nome.trim().length < 2) { setErroForm('Informe o nome do tipo.'); return; }
    let payload;
    if (tabela === 'tipos-discursos') {
      const tempoPadrao = Number(form.tempoPadraoSeg);
      if (!tempoPadrao || tempoPadrao < 5) { setErroForm('Informe o tempo padrão em segundos (mínimo 5).'); return; }
      payload = { nome: form.nome.trim(), slug: form.slug.trim() || undefined, tempoPadraoSeg: tempoPadrao, tempoMaxSeg: form.tempoMaxSeg === '' ? null : Number(form.tempoMaxSeg), ativo: form.ativo };
    } else {
      if (!form.sigla.trim()) { setErroForm('Informe a sigla.'); return; }
      payload = { nome: form.nome.trim(), sigla: form.sigla.trim().toUpperCase(), ativo: form.ativo };
      if (tabela === 'tipos-sessoes') {
        const etapas = parseEtapas(form.etapasTexto);
        if (!etapas.length) { setErroForm('Informe ao menos uma etapa (uma por linha, no formato chave: Nome).'); return; }
        payload.etapas = etapas;
      }
    }
    setSalvando(true);
    try {
      if (editando) await api.put(`/${tabela}/${editando.id}`, payload); else await api.post(`/${tabela}`, payload);
      setSucesso(editando ? 'Tipo atualizado.' : 'Tipo cadastrado.'); setModal(false); await carregar();
    } catch (err) { setErroForm(mensagemErro(err, 'Não foi possível salvar o tipo.')); } finally { setSalvando(false); }
  };
  const excluir = async (t) => {
    if (!window.confirm(`Excluir “${t.nome}”? Registros em uso podem impedir a exclusão.`)) return;
    setErro(''); setSucesso('');
    try { await api.delete(`/${tabela}/${t.id}`); setSucesso('Tipo excluído.'); await carregar(); }
    catch (e) { setErro(mensagemErro(e, 'Não foi possível excluir o tipo.')); }
  };

  return (
    <>
      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />
      <div className="d-flex justify-content-end mb-3">{podeGerenciar ? <button type="button" className="btn btn-sigep" onClick={abrirNovo}><i className="bi bi-plus-lg me-1" /> Novo {titulo}</button> : null}</div>
      <div className="sigep-card"><div className="sigep-card-body p-0 table-responsive">
        {carregando && !itens.length ? <div className="p-4"><Carregando /></div> : null}
        {!carregando && !itens.length ? <Vazio icone="bi-tags" titulo={`Nenhum ${titulo} cadastrado`} /> : null}
        {itens.length ? (
          <table className="table table-hover tabela-compacta align-middle mb-0">
            <thead><tr><th>{tabela === 'tipos-discursos' ? 'Identificador' : 'Sigla'}</th><th>Nome</th>{tabela === 'tipos-discursos' ? <th>Tempo padrão / máximo</th> : null}{tabela === 'tipos-sessoes' ? <th>Etapas</th> : null}<th>Situação</th><th className="text-end">Ações</th></tr></thead>
            <tbody>
              {itens.map((t) => (
                <tr key={t.id}>
                  <td><strong>{tabela === 'tipos-discursos' ? t.slug : t.sigla}</strong></td>
                  <td>{t.nome}</td>
                  {tabela === 'tipos-discursos' ? <td className="small">{t.tempo_padrao_seg}s{t.tempo_max_seg ? ` / ${t.tempo_max_seg}s` : ' / —'}</td> : null}
                  {tabela === 'tipos-sessoes' ? <td className="small">{Array.isArray(t.etapas) ? t.etapas.map((e) => e.nome).join(' → ') : '—'}</td> : null}
                  <td><span className={`etiqueta ${t.ativo ? 'etiqueta-sucesso' : 'etiqueta-neutra'}`}>{t.ativo ? 'Ativo' : 'Inativo'}</span></td>
                  <td className="text-end">{podeGerenciar ? (
                    <div className="d-flex gap-1 justify-content-end">
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(t)} title="Editar"><i className="bi bi-pencil" /></button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(t)} title="Excluir"><i className="bi bi-trash" /></button>
                    </div>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div></div>
      <ModalBase aberto={modal} titulo={editando ? `Editar ${titulo}` : `Novo ${titulo}`} aoFechar={() => setModal(false)} bloqueado={salvando} tamanho="md"
        rodape={<><button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button><button type="submit" form="form-tipo" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar'}</button></>}>
        <form id="form-tipo" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Nome" className="col-md-8" obrigatorio><input className="form-control" maxLength={160} value={form.nome} onChange={(e) => setForm((f) => ({ ...f, nome: e.target.value }))} /></Campo>
            {tabela === 'tipos-discursos' ? (
              <>
                <Campo rotulo="Slug (opcional)" className="col-md-4" dica="Ex.: grande-expediente"><input className="form-control" maxLength={60} value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} /></Campo>
                <Campo rotulo="Tempo padrão (s)" className="col-md-4" obrigatorio><input type="number" min="5" max="7200" className="form-control" value={form.tempoPadraoSeg} onChange={(e) => setForm((f) => ({ ...f, tempoPadraoSeg: e.target.value }))} /></Campo>
                <Campo rotulo="Tempo máximo (s)" className="col-md-4" dica="Vazio = sem limite próprio"><input type="number" min="5" max="7200" className="form-control" value={form.tempoMaxSeg} onChange={(e) => setForm((f) => ({ ...f, tempoMaxSeg: e.target.value }))} /></Campo>
              </>
            ) : (
              <Campo rotulo="Sigla" className="col-md-4" obrigatorio><input className="form-control text-uppercase" maxLength={15} value={form.sigla} onChange={(e) => setForm((f) => ({ ...f, sigla: e.target.value }))} /></Campo>
            )}
            {tabela === 'tipos-sessoes' ? (
              <Campo rotulo="Etapas" className="col-12" obrigatorio dica="Uma por linha, no formato chave: Nome. A ordem das linhas define a sequência no plenário.">
                <textarea className="form-control mono" rows="8" value={form.etapasTexto} onChange={(e) => setForm((f) => ({ ...f, etapasTexto: e.target.value }))} />
              </Campo>
            ) : null}
            <div className="col-12"><div className="form-check"><input id="tipo-ativo" type="checkbox" className="form-check-input" checked={form.ativo} onChange={(e) => setForm((f) => ({ ...f, ativo: e.target.checked }))} /><label htmlFor="tipo-ativo" className="form-check-label">Ativo</label></div></div>
          </div>
        </form>
      </ModalBase>
    </>
  );
}
