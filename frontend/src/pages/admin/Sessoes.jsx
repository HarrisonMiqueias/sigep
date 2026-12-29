import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { formatarData, formatarHoraCurta, hojeISO, isoParaInput, rotulo } from '../../utils/format.js';
import { Carregando, Paginacao, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Campo, Feedback, ModalBase, SelectIcone } from '../../components/Ui.jsx';

const FORM_VAZIO = {
  tipoSessaoId: '', legislaturaId: '', data: hojeISO(), horarioPrevisto: '09:00', local: 'Plenário',
  titulo: '', numero: '', presidenteId: '', observacoes: '',
};

function linhaDataSessao(s) {
  const data = s?.data ? new Date(`${String(s.data).slice(0, 10)}T00:00:00`) : null;
  const hoje = new Date();
  const mesmaData = data
    && data.getFullYear() === hoje.getFullYear()
    && data.getMonth() === hoje.getMonth()
    && data.getDate() === hoje.getDate();
  const dia = mesmaData
    ? 'Hoje'
    : (data && !Number.isNaN(data.getTime()) ? data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : formatarData(s?.data));
  const hora = s?.horario_previsto ? formatarHoraCurta(s.horario_previsto) : '';
  return [dia, hora].filter(Boolean).join(' · ');
}

export default function Sessoes() {
  const { temPermissao, usuario } = useAuth();
  const navigate = useNavigate();
  const [lista, setLista] = useState({ itens: [], total: 0, totalPaginas: 1 });
  const [filtros, setFiltros] = useState({ situacao: '', texto: '' });
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [tipos, setTipos] = useState([]);
  const [legislaturas, setLegislaturas] = useState([]);
  const [vereadores, setVereadores] = useState([]);
  const [modal, setModal] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState('');
  const debounce = useRef(null);

  const podeCriar = temPermissao('sessoes.criar');
  const podeEditar = temPermissao('sessoes.editar');
  const podeExcluir = Boolean(usuario?.superadmin);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const params = { pagina, limite: 10 };
      if (filtros.situacao) params.situacao = filtros.situacao;
      if (filtros.texto.trim()) params.texto = filtros.texto.trim();
      const { data } = await api.get('/sessoes', { params });
      setLista({ itens: data.itens || [], total: data.total || 0, totalPaginas: data.totalPaginas || 1 });
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar as sessões.'));
    } finally {
      setCarregando(false);
    }
  }, [pagina, filtros]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    (async () => {
      const [rt, rl, rv] = await Promise.all([
        api.get('/tipos-sessoes').catch(() => ({ data: { itens: [] } })),
        api.get('/legislaturas').catch(() => ({ data: { itens: [] } })),
        api.get('/vereadores', { params: { limite: 200 } }).catch(() => ({ data: { itens: [] } })),
      ]);
      setTipos((rt.data.itens || []).filter((t) => t.ativo !== false));
      setLegislaturas(rl.data.itens || []);
      setVereadores(rv.data.itens || []);
    })();
  }, []);

  const buscarComDebounce = (novo) => {
    setFiltros(novo);
    setPagina(1);
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {}, 250);
  };

  const abrirNova = () => {
    const legAtiva = legislaturas.find((l) => l.ativa);
    setEditando(null);
    setForm({
      ...FORM_VAZIO,
      tipoSessaoId: tipos[0]?.id || '',
      legislaturaId: legAtiva?.id || legislaturas[0]?.id || '',
      data: hojeISO(),
    });
    setErroForm('');
    setModal(true);
  };

  const abrirEdicao = (s) => {
    setEditando(s);
    setForm({
      tipoSessaoId: s.tipo_sessao_id,
      legislaturaId: s.legislatura_id,
      data: isoParaInput(s.data),
      horarioPrevisto: s.horario_previsto ? String(s.horario_previsto).slice(0, 5) : '',
      local: s.local || '',
      titulo: s.titulo || '',
      numero: s.numero || '',
      presidenteId: s.presidente_id || '',
      observacoes: s.observacoes || '',
    });
    setErroForm('');
    setModal(true);
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErroForm('');
    if (!editando && !form.tipoSessaoId) { setErroForm('Selecione o tipo de sessão.'); return; }
    if (!form.data) { setErroForm('Informe a data da sessão.'); return; }
    setSalvando(true);
    try {
      if (editando) {
        const payload = {
          data: form.data,
          horarioPrevisto: form.horarioPrevisto || null,
          local: form.local || null,
          titulo: form.titulo.trim() || null,
          presidenteId: form.presidenteId || null,
          observacoes: form.observacoes || null,
        };
        await api.put(`/sessoes/${editando.id}`, payload);
        setSucesso('Sessão atualizada.');
        setModal(false);
        await carregar();
      } else {
        const payload = {
          tipoSessaoId: form.tipoSessaoId,
          legislaturaId: form.legislaturaId || undefined,
          data: form.data,
          horarioPrevisto: form.horarioPrevisto || undefined,
          local: form.local || undefined,
          titulo: form.titulo.trim() || undefined,
          numero: form.numero ? Number(form.numero) : undefined,
          presidenteId: form.presidenteId || undefined,
          observacoes: form.observacoes || undefined,
        };
        const { data } = await api.post('/sessoes', payload);
        setModal(false);
        setSucesso('Sessão criada. Abra a operação para iniciar a sessão e registrar as presenças.');
        navigate(`/admin/sessoes/${data.id}`);
      }
    } catch (err) {
      setErroForm(mensagemErro(err, 'Não foi possível salvar a sessão.'));
    } finally {
      setSalvando(false);
    }
  };

  const excluir = async (s) => {
    const nome = `${s.tipo_sigla || 'Sessão'} nº ${s.numero}/${s.ano}`;
    if (!window.confirm(`Excluir definitivamente a sessão ${nome}?\n\nEsta ação é permanente e removerá todos os dados relacionados à sessão (presenças, pauta, votações, votos, discursos, ocorrências e registros vinculados).`)) return;
    const confirmacao = window.prompt(`Para confirmar a exclusão definitiva de ${nome}, digite EXCLUIR:`);
    if (confirmacao !== 'EXCLUIR') {
      if (confirmacao !== null) setErro('Confirmação inválida. A sessão não foi excluída.');
      return;
    }
    setErro(''); setSucesso('');
    try {
      await api.delete(`/sessoes/${s.id}`);
      setSucesso('Sessão excluída definitivamente.');
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível excluir a sessão.'));
    }
  };

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Sessões</h1>
          <p>Agendamento e acompanhamento das sessões plenárias.</p>
        </div>
      </div>

      <Feedback erro={erro} sucesso={sucesso} aoFecharErro={() => setErro('')} aoFecharSucesso={() => setSucesso('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4 col-lg-3">
              <label className="form-label small fw-semibold mb-1">Situação</label>
              <SelectIcone
                valor={filtros.situacao}
                aoMudar={(v) => buscarComDebounce({ ...filtros, situacao: v })}
                placeholder="Todas as situações"
                opcoes={Object.entries({ agendada: 'Agendada', em_preparacao: 'Em preparação', em_andamento: 'Em andamento', suspensa: 'Suspensa', encerrada: 'Encerrada', cancelada: 'Cancelada' }).map(([valor, rotuloTexto]) => ({ valor, rotulo: rotuloTexto }))}
              />
            </div>
            <div className="col-md-5 col-lg-4">
              <label className="form-label small fw-semibold mb-1">Buscar</label>
              <input className="form-control" placeholder="Título, tipo ou local..." value={filtros.texto} onChange={(e) => buscarComDebounce({ ...filtros, texto: e.target.value })} />
            </div>
            <div className="col-md-3 col-lg-5 d-flex gap-2 justify-content-md-end">
              <button type="button" className="btn btn-outline-secondary" onClick={carregar}><i className="bi bi-arrow-clockwise me-1" /> Atualizar</button>
              {podeCriar ? (
                <button type="button" className="btn btn-sigep" onClick={abrirNova}><i className="bi bi-plus-lg me-1" /> Nova sessão</button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="sigep-card">
        <div className="sigep-card-body p-0 table-responsive">
          {carregando && !lista.itens.length ? <div className="p-4"><Carregando texto="Carregando sessões..." /></div> : null}
          {!carregando && lista.itens.length === 0 ? (
            <Vazio icone="bi-calendar2-week" titulo="Nenhuma sessão encontrada">
              {podeCriar ? 'Clique em “Nova sessão” para agendar a primeira sessão.' : 'Ajuste os filtros ou aguarde o agendamento.'}
            </Vazio>
          ) : null}
          {lista.itens.length ? (
            <table className="table table-hover tabela-compacta align-middle mb-0">
              <thead>
                <tr>
                  <th>Sessão</th>
                  <th>Data / local</th>
                  <th>Situação</th>
                  <th className="text-center">Presentes</th>
                  <th className="text-center">Votações</th>
                  <th className="text-end">Ações</th>
                </tr>
              </thead>
              <tbody>
                {lista.itens.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="fw-bold">{s.titulo}</div>
                      <div className="small texto-suave">{s.tipo_nome} · nº {s.numero}/{s.ano} · Legislatura {s.legislatura_numero}</div>
                      {s.presidente_nome ? <div className="small texto-suave">Presidente: {s.presidente_nome}</div> : null}
                    </td>
                    <td className="small">
                      <div className="fw-semibold">{linhaDataSessao(s)}</div>
                      <div className="texto-suave">{s.local || 'Plenário'}</div>
                    </td>
                    <td><StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} /></td>
                    <td className="text-center small"><strong>{s.presentes ?? 0}</strong> / {s.total_participantes ?? 0}</td>
                    <td className="text-center small">{s.total_votacoes ?? 0}</td>
                    <td className="text-end">
                      <div className="d-flex gap-1 justify-content-end flex-wrap">
                        <Link to={`/admin/sessoes/${s.id}`} className="btn btn-sm btn-sigep"><i className="bi bi-play-circle me-1" /> Operar</Link>
                        {podeEditar && ['agendada', 'em_preparacao'].includes(s.situacao) ? (
                          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => abrirEdicao(s)} title="Editar"><i className="bi bi-pencil" /></button>
                        ) : null}
                        {podeExcluir ? (
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(s)} title="Excluir definitivamente (superadmin)"><i className="bi bi-trash" /></button>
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
      <Paginacao page={pagina} totalPaginas={lista.totalPaginas} aoMudar={setPagina} total={lista.total} limite={10} />
      <div className="small texto-suave mt-2">
        Dica: clique em “Operar” para abrir a sessão, montar a pauta, iniciar a sessão e conduzir votações e discursos.
      </div>

      <ModalBase
        aberto={modal}
        titulo={editando ? 'Editar sessão' : 'Nova sessão'}
        aoFechar={() => setModal(false)}
        bloqueado={salvando}
        rodape={(
          <>
            <button type="button" className="btn btn-outline-secondary" disabled={salvando} onClick={() => setModal(false)}>Cancelar</button>
            <button type="submit" form="form-sessao" className="btn btn-sigep" disabled={salvando}>{salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Criar sessão'}</button>
          </>
        )}
      >
        <form id="form-sessao" onSubmit={salvar}>
          <Feedback erro={erroForm} aoFecharErro={() => setErroForm('')} />
          {editando ? (
            <div className="alert alert-info py-2 small">Sessão {editando.tipo_nome} nº {editando.numero}/{editando.ano}. Tipo, número e legislatura não podem ser alterados após a criação.</div>
          ) : (
            <div className="row g-2">
              <Campo rotulo="Tipo de sessão" className="col-md-7" obrigatorio>
                <SelectIcone
                  valor={form.tipoSessaoId}
                  aoMudar={(v) => setForm((f) => ({ ...f, tipoSessaoId: v }))}
                  placeholder="Selecione..."
                  opcoes={tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }))}
                />
              </Campo>
              <Campo rotulo="Legislatura" className="col-md-5">
                <SelectIcone
                  valor={form.legislaturaId}
                  aoMudar={(v) => setForm((f) => ({ ...f, legislaturaId: v }))}
                  placeholder="Legislatura ativa"
                  opcoes={legislaturas.map((l) => ({ valor: l.id, rotulo: `${l.numero}ª (${l.ano_inicio}-${l.ano_fim})${l.ativa ? ' — ativa' : ''}` }))}
                />
              </Campo>
              <Campo rotulo="Número (opcional)" className="col-md-4" dica="Vazio = próximo número do ano.">
                <input type="number" min="1" className="form-control" value={form.numero} onChange={(e) => setForm((f) => ({ ...f, numero: e.target.value }))} />
              </Campo>
            </div>
          )}
          <div className="row g-2">
            <Campo rotulo="Data" className="col-md-4" obrigatorio>
              <input type="date" className="form-control" value={form.data} onChange={(e) => setForm((f) => ({ ...f, data: e.target.value }))} />
            </Campo>
            <Campo rotulo="Horário previsto" className="col-md-3">
              <input type="time" className="form-control" value={form.horarioPrevisto} onChange={(e) => setForm((f) => ({ ...f, horarioPrevisto: e.target.value }))} />
            </Campo>
            <Campo rotulo="Local" className="col-md-5">
              <input className="form-control" maxLength={200} value={form.local} onChange={(e) => setForm((f) => ({ ...f, local: e.target.value }))} />
            </Campo>
            <Campo rotulo="Título (opcional)" className="col-md-12" dica="Se vazio, o sistema monta o título a partir do tipo e número da sessão.">
              <input className="form-control" maxLength={240} value={form.titulo} onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))} />
            </Campo>
            <Campo rotulo="Presidente da sessão (opcional)" className="col-md-12" dica="Também pode ser definido pela Mesa Diretora da legislatura.">
              <SelectIcone
                valor={form.presidenteId}
                aoMudar={(v) => setForm((f) => ({ ...f, presidenteId: v }))}
                placeholder="Automático (Mesa Diretora)"
                opcoes={vereadores.map((v) => ({ valor: v.id, rotulo: `${v.nome_parlamentar}${v.partido_sigla ? ` — ${v.partido_sigla}` : ''}` }))}
              />
            </Campo>
            <Campo rotulo="Observações" className="col-md-12">
              <textarea className="form-control" rows="2" maxLength={2000} value={form.observacoes} onChange={(e) => setForm((f) => ({ ...f, observacoes: e.target.value }))} />
            </Campo>
          </div>
          {!editando ? (
            <div className="small texto-suave">
              Ao criar, a sessão nasce <strong>agendada</strong> e já recebe automaticamente os parlamentares habilitados como participantes e as etapas do tipo de sessão.
            </div>
          ) : null}
        </form>
      </ModalBase>
    </div>
  );
}
