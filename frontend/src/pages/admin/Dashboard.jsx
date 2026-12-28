import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { api, mensagemErro } from '../../api/client.js';
import { formatarDataHora, rotulo } from '../../utils/format.js';
import { Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Feedback } from '../../components/Ui.jsx';

const CORES = ['#0b2545', '#1f6feb', '#c9a227', '#1c7c54', '#b42318', '#7a5b12', '#5b6b82', '#8a4b06'];

function Kpi({ icone, texto, valor, sub, cor = '#0b2545' }) {
  return (
    <div className="kpi">
      <div className="kpi-icone" style={{ background: `${cor}1a`, color: cor }}><i className={`bi ${icone}`} /></div>
      <div>
        <div className="kpi-valor">{valor ?? '—'}</div>
        <div className="kpi-rotulo">{texto}</div>
        {sub ? <div className="small texto-suave">{sub}</div> : null}
      </div>
    </div>
  );
}

function formatarLinhaSessao(s) {
  const data = s?.data ? new Date(`${String(s.data).slice(0, 10)}T00:00:00`) : null;
  const hoje = new Date();
  const mesmaData = data
    && data.getFullYear() === hoje.getFullYear()
    && data.getMonth() === hoje.getMonth()
    && data.getDate() === hoje.getDate();
  const dia = mesmaData
    ? 'Hoje'
    : data && !Number.isNaN(data.getTime())
      ? data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
      : '';
  const hora = String(s?.horario_previsto || '').slice(0, 5);
  return [dia, hora, s?.local || 'Plenário'].filter(Boolean).join(' · ');
}

export default function Dashboard() {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      const { data } = await api.get('/dashboard');
      setDados(data);
    } catch (e) {
      setErro(mensagemErro(e, 'Não foi possível carregar o painel.'));
    } finally { setCarregando(false); }
  }, []);

  useEffect(() => {
    carregar();
    const timer = setInterval(carregar, 30000);
    return () => clearInterval(timer);
  }, [carregar]);

  const partidos = useMemo(
    () => (dados?.vereadoresPorPartido || []).map((p, i) => ({
      nome: p.sigla || p.nome || 'Sem sigla',
      total: Number(p.total || 0),
      cor: p.cor || CORES[i % CORES.length],
    })),
    [dados],
  );
  const maxPartido = Math.max(1, ...partidos.map((p) => p.total));

  const situacoes = useMemo(
    () => (dados?.materiasPorSituacao || []).map((m, i) => ({
      nome: rotulo('materiaSituacao', m.situacao),
      total: Number(m.total || 0),
      cor: CORES[i % CORES.length],
    })),
    [dados],
  );
  const totalMaterias = situacoes.reduce((acc, s) => acc + s.total, 0);

  if (carregando && !dados) return <Carregando texto="Carregando indicadores..." />;

  return (
    <div>
      <Feedback erro={erro} aoFecharErro={() => setErro('')} />
      <div className="pagina-titulo">
        <div>
          <h1>Dashboard</h1>
          <p>Visão geral em tempo real · atualizado em {formatarDataHora(dados?.servidorEm)}.</p>
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-sigep btn-sm" onClick={carregar}><i className="bi bi-arrow-clockwise me-1" /> Atualizar</button>
          <Link to="/admin/sessoes" className="btn btn-sigep btn-sm"><i className="bi bi-calendar2-week me-1" /> Sessões</Link>
        </div>
      </div>

      <div className="kpi-grid mb-4">
        <Kpi icone="bi-people-fill" texto="Vereadores ativos" valor={dados?.vereadores?.ativos} sub={`${dados?.vereadores?.total ?? 0} cadastrados`} cor="#0b2545" />
        <Kpi icone="bi-calendar-event" texto="Sessões hoje" valor={dados?.sessoes?.hoje} sub={`${dados?.sessoes?.em_andamento ?? 0} em andamento · ${dados?.sessoes?.agendadas ?? 0} agendada${Number(dados?.sessoes?.agendadas || 0) === 1 ? '' : 's'}`} cor="#1f6feb" />
        <Kpi icone="bi-journal-text" texto="Matérias em tramitação" valor={dados?.materias?.em_tramitacao} sub={`${dados?.materias?.aguardando_votacao ?? 0} aguardando votação`} cor="#c9a227" />
        <Kpi icone="bi-check2-square" texto="Votações abertas" valor={dados?.votacoes?.abertas} sub={`${dados?.votacoes?.encerradas ?? 0} encerradas`} cor="#1c7c54" />
      </div>

      <div className="row g-3 mb-4">
        <div className="col-lg-7">
          <div className="sigep-card h-100">
            <div className="sigep-card-header"><h5>Vereadores por partido</h5></div>
            <div className="sigep-card-body">
              {partidos.length === 0 ? <Vazio icone="bi-bar-chart" titulo="Sem vereadores com vínculo partidário" /> : (
                <div className="d-flex flex-column gap-3">
                  {partidos.map((p) => (
                    <div key={p.nome} className="d-flex align-items-center gap-3">
                      <div className="small fw-semibold text-truncate" style={{ width: 92, flex: '0 0 92px' }}>{p.nome}</div>
                      <div className="flex-grow-1" style={{ height: 12, background: '#e9eef5', borderRadius: 999, overflow: 'hidden' }}>
                        <div style={{ width: `${(p.total / maxPartido) * 100}%`, minWidth: p.total > 0 ? 8 : 0, height: '100%', background: p.cor, borderRadius: 999 }} />
                      </div>
                      <div className="fw-bold text-end" style={{ width: 28 }}>{p.total}</div>
                    </div>
                  ))}
                  <div className="small texto-suave pt-2">Atualizado em tempo real conforme os cadastros e sessões.</div>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="col-lg-5">
          <div className="sigep-card h-100">
            <div className="sigep-card-header"><h5>Matérias por situação</h5></div>
            <div className="sigep-card-body">
              {situacoes.length === 0 ? <Vazio icone="bi-pie-chart" titulo="Sem matérias cadastradas" /> : (
                <div className="row align-items-center g-3">
                  <div className="col-sm-6 position-relative" style={{ height: 220 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie data={situacoes} dataKey="total" nameKey="nome" innerRadius={58} outerRadius={86} paddingAngle={2}>
                          {situacoes.map((s) => <Cell key={s.nome} fill={s.cor} />)}
                        </Pie>
                        <Tooltip formatter={(v, n) => [`${v}`, n]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="position-absolute top-50 start-50 translate-middle text-center" style={{ pointerEvents: 'none' }}>
                      <div className="fw-bold" style={{ fontSize: '1.6rem', lineHeight: 1, color: 'var(--sigep-primaria)' }}>{totalMaterias}</div>
                      <div className="small texto-suave">matérias</div>
                    </div>
                  </div>
                  <div className="col-sm-6">
                    {situacoes.map((s) => {
                      const pct = totalMaterias ? Math.round((s.total / totalMaterias) * 100) : 0;
                      return (
                        <div key={s.nome} className="d-flex align-items-center gap-2 mb-2 small">
                          <span style={{ width: 10, height: 10, borderRadius: 999, background: s.cor, display: 'inline-block', flex: '0 0 10px' }} />
                          <span className="text-truncate flex-grow-1">{s.nome}</span>
                          <strong style={{ minWidth: 42, textAlign: 'right' }}>{pct}%</strong>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-lg-5">
          <div className="sigep-card h-100">
            <div className="sigep-card-header"><h5>Próximas sessões</h5><Link to="/admin/sessoes" className="small">Ver todas</Link></div>
            <div className="sigep-card-body p-0">
              {(dados?.proximasSessoes || []).length === 0 ? <Vazio icone="bi-calendar-x" titulo="Nenhuma sessão futura agendada" /> : (
                <div className="list-group list-group-flush">
                  {(dados.proximasSessoes || []).map((s) => (
                    <div key={s.id} className="list-group-item d-flex justify-content-between align-items-center gap-3 py-3">
                      <div style={{ minWidth: 0 }}>
                        <div className="fw-semibold text-truncate">{s.titulo || `Sessão ${s.numero}/${s.ano}`}</div>
                        <div className="small texto-suave">{formatarLinhaSessao(s)}</div>
                      </div>
                      <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="col-lg-7">
          <div className="sigep-card h-100">
            <div className="sigep-card-header"><h5>Últimas votações</h5><Link to="/admin/votacoes" className="small">Ver todas</Link></div>
            <div className="sigep-card-body p-0">
              {(dados?.ultimasVotacoes || []).length === 0 ? <Vazio icone="bi-check2-square" titulo="Nenhuma votação registrada" /> : (
                <div className="list-group list-group-flush">
                  {(dados.ultimasVotacoes || []).map((v) => (
                    <div key={v.id} className="list-group-item py-3">
                      <div className="d-flex justify-content-between align-items-start gap-3">
                        <div style={{ minWidth: 0 }}>
                          <div className="fw-semibold text-truncate">{v.titulo}</div>
                          <div className="small texto-suave">Sessão {v.sessao_numero}/{v.sessao_ano} · {rotulo('modalidade', v.modalidade)}</div>
                        </div>
                        <div className="text-end" style={{ flex: '0 0 auto' }}>
                          <StatusBadge valor={v.resultado} rotulo={v.resultado ? rotulo('resultado', v.resultado) : '—'} />
                          <div className="small texto-suave mt-1 fw-semibold">{v.sim ?? 0} × {v.nao ?? 0} × {v.abstencao ?? 0}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
