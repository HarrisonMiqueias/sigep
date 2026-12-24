import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, mensagemErro } from '../../api/client.js';
import { useSessaoSocket } from '../../contexts/SocketContext.jsx';
import { formatarData, formatarDataHora, rotulo } from '../../utils/format.js';
import { Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Feedback, SelectIcone } from '../../components/Ui.jsx';
import GestaoDiscursos from '../../components/GestaoDiscursos.jsx';

export default function Discursos() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [sessoes, setSessoes] = useState([]);
  const [sessaoId, setSessaoId] = useState(searchParams.get('sessaoId') || '');
  const [estado, setEstado] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [atualizacao, setAtualizacao] = useState(0);

  useEffect(() => {
    api.get('/sessoes', { params: { limite: 100 } })
      .then(({ data }) => {
        const lista = data.itens || [];
        setSessoes(lista);
        if (!sessaoId) {
          const ativa = lista.find((s) => ['em_andamento', 'suspensa'].includes(s.situacao))
            || lista.find((s) => ['em_preparacao', 'agendada'].includes(s.situacao))
            || lista[0];
          if (ativa) setSessaoId(String(ativa.id));
        }
      })
      .catch((e) => setErro(mensagemErro(e, 'Não foi possível carregar as sessões.')))
      .finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const carregarEstado = useCallback(async (silencioso = false) => {
    if (!sessaoId) { setEstado(null); return; }
    if (!silencioso) setCarregando(true);
    try {
      const { data } = await api.get(`/sessoes/${sessaoId}/estado`);
      setEstado(data);
      setErro('');
    } catch (e) {
      if (!silencioso) setErro(mensagemErro(e, 'Não foi possível carregar a sessão.'));
    } finally {
      setCarregando(false);
    }
  }, [sessaoId]);

  useEffect(() => { carregarEstado(false); }, [carregarEstado]);

  useSessaoSocket({
    sessaoId: sessaoId || null,
    publico: false,
    ativo: Boolean(sessaoId),
    aoEvento: (nome) => {
      if (nome === 'servidor:ola') return;
      setAtualizacao((a) => a + 1);
      carregarEstado(true);
    },
    aoConectar: () => setAtualizacao((a) => a + 1),
  });

  const trocarSessao = (novoId) => {
    setSessaoId(novoId);
    setEstado(null);
    if (novoId) setSearchParams({ sessaoId: novoId }, { replace: true });
    else setSearchParams({}, { replace: true });
  };

  const s = estado?.sessao || null;
  const aposInicio = s && ['em_andamento', 'suspensa', 'encerrada'].includes(s.situacao);
  const encerrada = s && ['encerrada', 'cancelada'].includes(s.situacao);

  return (
    <div>
      <div className="pagina-titulo">
        <div>
          <h1>Discursos e apartes</h1>
          <p>Controle de inscrições, tempos de fala com cronômetro no servidor, alertas e pedidos de aparte.</p>
        </div>
        <Link to="/admin/sessoes" className="btn btn-outline-sigep btn-sm"><i className="bi bi-calendar2-week me-1" /> Sessões</Link>
      </div>

      <Feedback erro={erro} aoFecharErro={() => setErro('')} />

      <div className="sigep-card mb-3">
        <div className="sigep-card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-6 col-lg-4">
              <label className="form-label small fw-semibold mb-1">Sessão</label>
              <SelectIcone
                valor={sessaoId}
                aoMudar={trocarSessao}
                placeholder={sessoes.length ? 'Selecione uma sessão...' : 'Nenhuma sessão cadastrada'}
                opcoes={sessoes.map((x) => ({
                  valor: x.id,
                  rotulo: `${x.tipo_sigla || 'Sessão'} ${x.numero}/${x.ano} — ${formatarData(x.data)} (${rotulo('sessaoSituacao', x.situacao)})`,
                }))}
              />
            </div>
            {s ? (
              <div className="col-md-6 col-lg-8">
                <div className="d-flex align-items-center gap-2 flex-wrap small">
                  <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
                  <span className="fw-semibold">{s.titulo}</span>
                  {s.presidente_nome ? <span className="texto-suave">· Presidente: {s.presidente_nome}</span> : null}
                </div>
                <div className="small texto-suave mt-1">
                  {formatarData(s.data)}
                  {s.inicio_em ? ` · iniciada em ${formatarDataHora(s.inicio_em)}` : ' · ainda não iniciada'}
                  {s.etapa_atual_chave ? ` · etapa: ${String(s.etapa_atual_chave).replace(/_/g, ' ')}` : ''}
                </div>
              </div>
            ) : null}
          </div>
          {s ? (
            <div className="small texto-suave mt-2">
              {!aposInicio ? 'A sessão precisa ser iniciada para que os discursos possam ser controlados.' : null}
              {aposInicio && !encerrada ? 'Use o painel abaixo para inscrever, iniciar, pausar e encerrar discursos e responder apartes.' : null}
              {encerrada ? 'Sessão encerrada ou cancelada: discursos não podem mais ser iniciados.' : null}
              {' '}
              <Link to={`/admin/sessoes/${sessaoId}`} className="text-decoration-none">Abrir operação da sessão <i className="bi bi-arrow-right-short" /></Link>
            </div>
          ) : null}
        </div>
      </div>

      {carregando && !estado ? <Carregando texto="Carregando discursos..." /> : null}

      {!carregando && !sessaoId ? (
        <div className="sigep-card"><div className="sigep-card-body"><Vazio icone="bi-mic" titulo="Nenhuma sessão selecionada">Selecione uma sessão para gerenciar discursos.</Vazio></div></div>
      ) : null}

      {sessaoId && s ? (
        <>
          <div className="row g-2 mb-3">
            <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-icone"><i className="bi bi-people" /></div><div><div className="kpi-valor">{estado.quorum?.presentes ?? 0}</div><div className="kpi-rotulo">Presentes</div></div></div></div>
            <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-icone"><i className="bi bi-list-ol" /></div><div><div className="kpi-valor">{estado.pauta?.itens?.length ?? 0}</div><div className="kpi-rotulo">Itens na pauta</div></div></div></div>
            <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-icone"><i className="bi bi-check2-square" /></div><div><div className="kpi-valor">{estado.votacoes?.length ?? 0}</div><div className="kpi-rotulo">Votações</div></div></div></div>
            <div className="col-6 col-md-3"><div className="kpi"><div className="kpi-icone"><i className="bi bi-journal-text" /></div><div><div className="kpi-valor">{estado.ocorrencias?.length ?? 0}</div><div className="kpi-rotulo">Ocorrências</div></div></div></div>
          </div>
          <div className="sigep-card">
            <div className="sigep-card-header"><h5>Gestão de discursos</h5></div>
            <div className="sigep-card-body">
              <GestaoDiscursos
                sessaoId={sessaoId}
                atualizacao={atualizacao}
                aoMudar={() => { setAtualizacao((a) => a + 1); carregarEstado(true); }}
              />
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
