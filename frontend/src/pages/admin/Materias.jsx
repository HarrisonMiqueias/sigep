import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { hojeISO, rotulo } from '../../utils/format.js';
import { Carregando, Paginacao, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

export const SITUACOES_MATERIA = [
  'apresentada', 'em_tramitacao', 'aguardando_votacao', 'em_discussao', 'em_votacao',
  'aprovada', 'rejeitada', 'arquivada', 'retirada', 'adiada',
];

const FORM_VAZIO = {
  tipoMateriaId: '', ano: String(new Date().getFullYear()), numero: '', ementa: '', textoIntegral: '',
  dataApresentacao: hojeISO(), comissaoId: '', situacao: 'apresentada', autorVereadorId: '', autorNome: '',
};

export default function Materias() {
  const { temPermissao } = useAuth();
  const podeCriar = temPermissao('materias.criar');
  const podeEditar = temPermissao('materias.editar');
  const podeExcluir = temPermissao('materias.excluir');

  const [lista, setLista] = useState({ itens: [], total: 0, totalPaginas: 1 });
  const [filtros, setFiltros] = useState({ texto: '', situacao: '', tipoMateriaId: '', ano: '' });
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [tipos, setTipos] = useState([]);
  const [comissoes, setComissoes] = useState([]);
  const [vereadores, setVereadores] = useState([]);
  const debounce = useRef(null);

  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(FORM_VAZIO);
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = { pagina, limite: 15 };
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      if (filtros.situacao) params.situacao = filtros.situacao;
      if (filtros.tipoMateriaId) params.tipoMateriaId = filtros.tipoMateriaId;
      if (filtros.ano) params.ano = filtros.ano;
      const { data } = await api.get('/materias', { params });
      setLista({ itens: data.itens || [], total: data.total || 0, totalPaginas: data.totalPaginas || 1 });
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar as matérias.'));
    } finally {
      setCarregando(false);
    }
  }, [pagina, filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    Promise.all([
      api.get('/tipos-materias', { params: { incluirInativos: true } }).catch(() => ({ data: { itens: [] } })),
      api.get('/comissoes').catch(() => ({ data: { itens: [] } })),
      api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })),
    ]).then(([rt, rc, rv]) => {
      setTipos(rt.data.itens || []);
      setComissoes(rc.data.itens || []);
      setVereadores(rv.data.itens || []);
    });
  }, []);

  const filtrar = (novo) => {
    setFiltros(novo);
    setPagina(1);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const abrirNova = () => {
    const tiposAtivos = tipos.filter((t) => t.ativo !== false);
    setForm({ ...FORM_VAZIO, tipoMateriaId: tiposAtivos[0]?.id || tipos[0]?.id || '', ano: String(new Date().getFullYear()), dataApresentacao: hojeISO() });
    setErroForm('');
    setModal(true);
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (!form.tipoMateriaId) { setErroForm('Selecione o tipo de matéria.'); return; }
    if (form.ementa.trim().length < 10) { setErroForm('Informe a ementa (mínimo 10 caracteres).'); return; }
    setSalvando(true);
    try {
      const autores = [];
      if (form.autorVereadorId) autores.push({ vereadorId: form.autorVereadorId, tipo: 'autor' });
      else if (form.autorNome.trim()) autores.push({ nomeAutor: form.autorNome.trim(), tipo: 'autor' });
      const payload = {
        tipoMateriaId: form.tipoMateriaId,
        ano: Number(form.ano) || undefined,
        numero: form.numero ? Number(form.numero) : undefined,
        ementa: form.ementa.trim(),
        textoIntegral: form.textoIntegral.trim() || undefined,
        dataApresentacao: form.dataApresentacao || undefined,
        comissaoId: form.comissaoId || undefined,
        situacao: form.situacao,
        autores,
      };
      await api.post('/materias', payload);
      setSucesso('Matéria protocolada. Abra os detalhes para incluir autores, tramitações e documentos.');
      setModal(false);
      await carregar();
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível cadastrar a matéria.'));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async (m) => {
    if (!window.confirm(`Excluir ${m.tipo_sigla} ${m.numero}/${m.ano}? Matérias em pauta ou votação não podem ser excluídas.`)) return;
    setErro(''); setSucesso('');
    try {
      await api.delete(`/materias/${m.id}`);
      setSucesso('Matéria excluída.');
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir a matéria.'));
    }
  };

  const anosOpcoes = useMemo(() => {
    const a = new Date().getFullYear();
    return Array.from({ length: 8 }, (_, i) => String(a + 1 - i));
  }, []);

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Matérias legislativas</h1>
          <p>Protocolo, tramitação, autores, documentos e histórico de deliberação.</p>
        </div>
        {podeCriar ? (
          <button type="button" className="btn btn-sigep" onClick={abrirNova}><i className="bi bi-plus-lg me-1" /> Nova matéria</button>
        ) : null}
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small fw-semibold mb-1">Buscar</label>
              <input className="form-control" placeholder="Ementa, número, sigla..." value={filtros.texto}
                onChange={(e) => filtrar({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Tipo</label>
              <SelectIcone valor={filtros.tipoMateriaId} aoMudar={(v) => filtrar({ ...filtros, tipoMateriaId: v })} placeholder="Todos"
                opcoes={tipos.map((t) => ({ valor: t.id, rotulo: `${t.sigla} — ${t.nome}` }))} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone valor={filtros.situacao} aoMudar={(v) => filtrar({ ...filtros, situacao: v })} placeholder="Todas"
                opcoes={SITUACOES_MATERIA.map((s) => ({ valor: s, rotulo: rotulo('materiaSituacao', s) }))} />
            </div>
            <div className="col-md-1">
              <label className="form-label small fw-semibold mb-1">Ano</label>
              <SelectIcone valor={filtros.ano} aoMudar={(v) => filtrar({ ...filtros, ano: v })} placeholder="Todos"
                opcoes={anosOpcoes.map((a) => ({ valor: a, rotulo: a }))} />
            </div>
            <div className="col-md-1 d-grid">
              <button type="button" className="btn btn-outline-secondary" title="Atualizar" onClick={carregar}><i className="bi bi-arrow-clockwise" /></button>
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !lista.itens.length ? <div className="p-4"><Carregando texto="Carregando matérias..." /></div> : null}
          {!carregando && lista.itens.length === 0 ? (
            <Vazio icone="bi-journal-text" titulo="Nenhuma matéria encontrada">
              {podeCriar ? 'Clique em “Nova matéria” para protocolar.' : 'Ajuste os filtros de busca.'}
            </Vazio>
          ) : null}
          {lista.itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Matéria</th>
                  <th>Ementa</th>
                  <th>Autores</th>
                  <th>Situação</th>
                  <th className="text-center">Docs</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {lista.itens.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <Link to={`/admin/materias/${m.id}`} className="fw-bold text-decoration-none">{m.tipo_sigla} {m.numero}/{m.ano}</Link>
                      <div className="small texto-suave">{m.tipo_nome}</div>
                    </td>
                    <td className="small" style={{ maxWidth: 380 }}>
                      <div className="texto-quebra" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.ementa}</div>
                      {m.comissao_sigla ? <div className="texto-suave mt-1"><i className="bi bi-people me-1" />{m.comissao_sigla}</div> : null}
                    </td>
                    <td className="small">{m.autores || <span className="texto-suave">—</span>}</td>
                    <td><StatusBadge valor={m.situacao} rotulo={rotulo('materiaSituacao', m.situacao)} /></td>
                    <td className="text-center small">{m.total_documentos ?? 0}</td>
                    <td className="text-end">
                      <div className="d-flex gap-1 justify-content-end">
                        <Link to={`/admin/materias/${m.id}`} className="btn btn-sm btn-outline-sigep" title="Detalhes"><i className="bi bi-eye" /></Link>
                        {podeExcluir ? (
                          <button type="button" className="btn btn-sm btn-outline-danger" title="Excluir" onClick={() => excluir(m)}><i className="bi bi-trash" /></button>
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
      <Paginacao page={pagina} totalPaginas={lista.totalPaginas} aoMudar={setPagina} total={lista.total} limite={15} />

      <ModalBase
        aberto={modal}
        titulo="Nova matéria legislativa"
        aoFechar={() => setModal(false)}
        bloqueado={salvando}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-materia" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Protocolando...' : 'Protocolar matéria'}</button>
          </>
        )}
      >
        <form id="form-materia" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          <div className="row g-2">
            <Campo rotulo="Tipo de matéria" className="col-md-5" obrigatorio>
              <SelectIcone valor={form.tipoMateriaId} aoMudar={(v) => setForm((f) => ({ ...f, tipoMateriaId: v }))} placeholder="Selecione..."
                opcoes={tipos.filter((t) => t.ativo !== false || t.id === form.tipoMateriaId).map((t) => ({ valor: t.id, rotulo: `${t.sigla} — ${t.nome}${t.ativo === false ? ' (inativo)' : ''}` }))} />
            </Campo>
            <Campo rotulo="Ano" className="col-md-3" obrigatorio>
              <input type="number" min="2000" max="2100" className="form-control" value={form.ano} onChange={(e) => setForm((f) => ({ ...f, ano: e.target.value }))} />
            </Campo>
            <Campo rotulo="Número" className="col-md-4" dica="Vazio = próximo número disponível.">
              <input type="number" min="1" className="form-control" value={form.numero} placeholder="Automático" onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))} />
            </Campo>
            <Campo rotulo="Ementa" className="col-12" obrigatorio dica="Mínimo de 10 caracteres. Resumo do objeto da matéria.">
              <textarea className="form-control" rows="3" maxLength={2000} value={form.ementa} onChange={(e) => setForm((f) => ({ ...f, ementa: e.target.value }))} />
            </Campo>
            <Campo rotulo="Texto integral (opcional)" className="col-12">
              <textarea className="form-control" rows="4" value={form.textoIntegral} onChange={(e) => setForm((f) => ({ ...f, textoIntegral: e.target.value }))} />
            </Campo>
            <Campo rotulo="Data de apresentação" className="col-md-4">
              <input type="date" className="form-control" value={form.dataApresentacao} onChange={(e) => setForm((f) => ({ ...f, dataApresentacao: e.target.value }))} />
            </Campo>
            <Campo rotulo="Comissão" className="col-md-4">
              <SelectIcone valor={form.comissaoId} aoMudar={(v) => setForm((f) => ({ ...f, comissaoId: v }))} placeholder="Nenhuma"
                opcoes={comissoes.map((c) => ({ valor: c.id, rotulo: `${c.sigla} — ${c.nome}` }))} />
            </Campo>
            <Campo rotulo="Situação inicial" className="col-md-4">
              <SelectIcone valor={form.situacao} aoMudar={(v) => setForm((f) => ({ ...f, situacao: v }))}
                opcoes={SITUACOES_MATERIA.filter((s) => !['aprovada', 'rejeitada'].includes(s)).map((s) => ({ valor: s, rotulo: rotulo('materiaSituacao', s) }))} />
            </Campo>
            <Campo rotulo="Autor (vereador)" className="col-md-6">
              <SelectIcone valor={form.autorVereadorId} aoMudar={(v) => setForm((f) => ({ ...f, autorVereadorId: v, autorNome: v ? '' : f.autorNome }))} placeholder="Sem vereador vinculado"
                opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))} />
            </Campo>
            <Campo rotulo="Ou nome do autor (externo)" className="col-md-6">
              <input className="form-control" maxLength={160} value={form.autorNome} disabled={Boolean(form.autorVereadorId)}
                placeholder="Ex.: Mesa Diretora, Prefeitura Municipal..." onChange={(e) => setForm((f) => ({ ...f, autorNome: e.target.value }))} />
            </Campo>
          </div>
        </form>
      </ModalBase>
    </div>
  );
}
