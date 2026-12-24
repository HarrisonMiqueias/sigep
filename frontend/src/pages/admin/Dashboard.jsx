import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, mensagemErro } from '../../api/client.js';
import { formatarDataHora, rotulo } from '../../utils/format.js';
import { Carregando, StatusBadge, Vazio } from '../../components/Comuns.jsx';
import { Feedback } from '../../components/Ui.jsx';

const CORES = ['#0b2545', '#1f6feb', '#c9a227', '#1c7c54', '#b42318', '#7a5b12', '#5b6b82', '#8a4b06'];

function Kpi({ icone, rotulo: texto, valor, sub, cor = '' }) {
  return (
    <div className="kpi">
      <div className="kpi-icone" style={cor ? { background: `${cor}1a`, color: cor } : undefined}><i className={`bi ${icone}`} /></div>
      <div>
        <div className="kpi-valor">{valor ?? '—'}</div>
        <div className="kpi-rotulo">{texto}</div>
        {sub ? <div className="small texto-suave">{sub}</div> : null}
      </div>
    </div>
  );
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

  if (carregando && !dados) return <Carregando texto="Carregando indicadores..." />;

  const partidos = (dados?.vereadoresPorPartido || []).map((p) => ({ nome: p.sigla, total: Number(p.total || 0), cor: p.cor || '#1f6feb' }));
  const situacoes = (dados?.materiasPorSituacao || []).map((m) => ({ nome: rotulo('materiaSituacao', m.situacao), total: Number(m.total || 0) }));

  return (
    <div>
      <Feedback erro={erro} aoFecharErro={() => setErro('')} />
      <div className="pagina-titulo">
        <div>
          <h1>Visão geral da Câmara</h1>
          <p>Indicadores atualizados em {formatarDataHora(dados?.servidorEm)} · dados reais do banco PostgreSQL.</p>
        </div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-sigep btn-sm" onClick={carregar}><i className="bi bi-arrow-clockwise me-1" /> Atualizar</button>
          <Link to="/admin/sessoes" className="btn btn-sigep btn-sm"><i className="bi bi-calendar2-week me-1" /> Sessões</Link>
        </div>
      </div>

      <div className="kpi-grid mb-4">
        <Kpi icone="bi-people" texto="Vereadores ativos" valor={dados?.vereadores?.ativos} sub={`${dados?.vereadores?.total ?? 0} cadastrados`} cor="#0b2545" />
        <Kpi icone="bi-calendar-event" texto="Sessões hoje" valor={dados?.sessoes?.hoje} sub={`${dados?.sessoes?.em_andamento ?? 0} em andamento · ${dados?.sessoes?.agendadas ?? 0} agendadas`} cor="#1f6feb" />
        <Kpi icone="bi-journal-text" texto="Matérias em tramitação" valor={dados?.materias?.em_tramitacao} sub={`${dados?.materias?.aguardando_votacao ?? 0} aguardando votação`} cor="#c9a227" />
        <Kpi icone="bi-check2-square" texto="Votações abertas" valor={dados?.votacoes?.abertas} sub={`${dados?.votacoes?.encerradas ?? 0} encerradas`} cor="#1c7c54" />
        <Kpi icone="bi-tablet-landscape" texto="Tablets ativos" valor={dados?.dispositivos?.ativos} sub={`${dados?.dispositivos?.pendentes ?? 0} pendentes · ${dados?.dispositivos?.bloqueados ?? 0} bloqueados`} cor="#b54708" />
        <Kpi icone="bi-check2-circle" texto="Matérias aprovadas" valor={dados?.materias?.aprovadas} sub={`${dados?.materias?.rejeitadas ?? 0} rejeitadas`} cor="#1c7c54" />
      </div>

      <div className="row g-3 mb-4">
        <div className="col-lg-7">
          <div className="sigep-card h-100">
            <div className="sigep-card-header"><h5>Vereadores por partido</h5></div>
            <div className="sigep-card-body">
              {partidos.length === 0 ? <Vazio icone="bi-bar-chart" titulo="Sem vereadores com vínculo partidário" /> : (
                <div style={{ width: '100%', height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={partidos} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="nome" tickLine={false} />
                      <YAxis allowDecimals={false} tickLine={false} />
                      <Tooltip formatter={(v) => [`${v} vereador(es)`, 'Total']} />
                      <Bar dataKey="total" radius={[6, 6, 0, 0]}>
                        {partidos.map((p, i) => <Cell key={p.nome + i} fill={p.cor || CORES[i % CORES.length]} />)}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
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
                <div className="row align-items-center g-2">
                  <div className="col-7" style={{ height: 220 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie data={situacoes} dataKey="total" nameKey="nome" innerRadius={48} outerRadius={82} paddingAngle={2}>
                          {situacoes.map((s, i) => <Cell key={s.nome} fill={CORES[i % CORES.length]} />)}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="col-5">
                    {situacoes.map((s, i) => (
                      <div key={s.nome} className="small d-flex align-items-center gap-2 mb-1">
                        <span style={{ width: 10, height: 10, borderRadius: 3, background: CORES[i % CORES.length], display: 'inline-block' }} />
                        <span className="text-truncate flex-grow-1">{s.nome}</span><strong>{s.total}</strong>
                      </div>
                    ))}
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
                    <div key={s.id} className="list-group-item d-flex justify-content-between align-items-center gap-2">
                      <div>
                        <div className="fw-semibold">{s.titulo}</div>
                        <div className="small texto-suave">Nº {s.numero}/{s.ano} · {formatarDataHora(s.data)} {String(s.horario_previsto || '').slice(0, 5)} · {s.local || 'Plenário'}</div>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <StatusBadge valor={s.situacao} rotulo={rotulo('sessaoSituacao', s.situacao)} />
                        <Link to={`/admin/sessoes/${s.id}`} className="btn btn-sm btn-outline-sigep">Abrir</Link>
                      </div>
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
            <div className="sigep-card-body p-0 table-responsive">
              {(dados?.ultimasVotacoes || []).length === 0 ? <Vazio icone="bi-check2-square" titulo="Nenhuma votação registrada" /> : (
                <table className="table table-hover tabela-compacta mb-0">
                  <thead><tr><th>Votação</th><th>Sessão</th><th>Status</th><th>Resultado</th><th className="text-end">SIM / NÃO / ABST.</th></tr></thead>
                  <tbody>
                    {(dados.ultimasVotacoes || []).map((v) => (
                      <tr key={v.id}>
                        <td>
                          <div className="fw-semibold">{v.titulo}</div>
                          <div className="small texto-suave">{rotulo('modalidade', v.modalidade)} · {v.secreta ? 'secreta' : 'pública'} · {v.turno}º turno</div>
                        </td>
                        <td className="small">{v.sessao_numero}/{v.sessao_ano}</td>
                        <td><StatusBadge valor={v.status} /></td>
                        <td><StatusBadge valor={v.resultado} rotulo={v.resultado ? rotulo('resultado', v.resultado) : '—'} /></td>
                        <td className="text-end small"><strong>{v.sim ?? 0}</strong> / <strong>{v.nao ?? 0}</strong> / <strong>{v.abstencao ?? 0}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
