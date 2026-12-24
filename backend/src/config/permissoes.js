/**
 * Catálogo oficial de permissões do SIGEP.
 * Cada permissão protege uma operação no backend (nunca apenas um botão na tela).
 */
export const CATALOGO_PERMISSOES = [
  // Dashboard
  ['dashboard.ver', 'dashboard', 'Visualizar o dashboard administrativo'],

  // Vereadores
  ['vereadores.ver', 'vereadores', 'Consultar vereadores e histórico parlamentar'],
  ['vereadores.criar', 'vereadores', 'Cadastrar vereadores e vínculos'],
  ['vereadores.editar', 'vereadores', 'Editar dados, partido, licenças e mandatos'],
  ['vereadores.excluir', 'vereadores', 'Excluir logicamente cadastros sem histórico'],
  ['vereadores.ver_cpf', 'vereadores', 'Visualizar CPF completo (dado restrito, auditado)'],

  // Estrutura parlamentar
  ['partidos.ver', 'partidos', 'Consultar partidos'],
  ['partidos.gerenciar', 'partidos', 'Criar, editar e excluir partidos'],
  ['legislaturas.ver', 'legislaturas', 'Consultar legislaturas'],
  ['legislaturas.gerenciar', 'legislaturas', 'Criar, editar e excluir legislaturas'],
  ['mesa.ver', 'mesa', 'Consultar mesas diretoras'],
  ['mesa.gerenciar', 'mesa', 'Criar, editar e excluir mesas diretoras'],

  // Usuários e perfis
  ['usuarios.ver', 'usuarios', 'Consultar usuários'],
  ['usuarios.gerenciar', 'usuarios', 'Criar, editar, bloquear e excluir usuários'],
  ['perfis.ver', 'perfis', 'Consultar perfis e permissões'],
  ['perfis.gerenciar', 'perfis', 'Criar e editar perfis e permissões'],

  // Sessões
  ['sessoes.ver', 'sessoes', 'Consultar sessões legislativas'],
  ['sessoes.criar', 'sessoes', 'Agendar sessões legislativas'],
  ['sessoes.editar', 'sessoes', 'Editar dados da sessão e ata'],
  ['sessoes.excluir', 'sessoes', 'Excluir sessões não realizadas'],
  ['sessoes.operar', 'sessoes', 'Operar a sessão (etapas, ocorrências, telão)'],
  ['sessoes.iniciar', 'sessoes', 'Abrir/iniciar a sessão'],
  ['sessoes.suspender', 'sessoes', 'Suspender a sessão'],
  ['sessoes.retomar', 'sessoes', 'Retomar a sessão suspensa'],
  ['sessoes.encerrar', 'sessoes', 'Encerrar a sessão'],
  ['sessoes.cancelar', 'sessoes', 'Cancelar sessão não realizada'],
  ['presenca.gerenciar', 'sessoes', 'Registrar ou corrigir presença excepcionalmente'],

  // Matérias e pauta
  ['materias.ver', 'materias', 'Consultar matérias legislativas'],
  ['materias.criar', 'materias', 'Cadastrar matérias legislativas'],
  ['materias.editar', 'materias', 'Editar matérias, documentos e tramitação'],
  ['materias.excluir', 'materias', 'Excluir logicamente matérias sem histórico'],
  ['pauta.editar', 'pauta', 'Organizar a pauta da sessão'],
  ['pauta.publicar', 'pauta', 'Publicar a pauta da sessão'],

  // Votações
  ['votacoes.ver', 'votacoes', 'Consultar votações e resultados'],
  ['votacoes.preparar', 'votacoes', 'Preparar votações'],
  ['votacoes.abrir', 'votacoes', 'Abrir votações (autorização regimental)'],
  ['votacoes.encerrar', 'votacoes', 'Encerrar votações e declarar resultado simbólico'],
  ['votacoes.cancelar', 'votacoes', 'Cancelar votações sem votos'],
  ['votacoes.desempate', 'votacoes', 'Proferir voto de desempate'],
  ['votacoes.impedir', 'votacoes', 'Registrar impedimento ou suspeição em votação'],

  // Discursos
  ['discursos.ver', 'discursos', 'Consultar discursos e inscrições'],
  ['discursos.gerenciar', 'discursos', 'Gerenciar inscrições e ordem de fala'],
  ['discursos.operar', 'discursos', 'Iniciar, pausar, retomar, acrescer tempo e encerrar discursos'],

  // Dispositivos e painel
  ['dispositivos.ver', 'dispositivos', 'Consultar tablets e dispositivos'],
  ['dispositivos.gerenciar', 'dispositivos', 'Cadastrar, autorizar, bloquear e desvincular dispositivos'],
  ['painel.ver', 'painel', 'Acessar o painel de controle do telão'],
  ['painel.configurar', 'painel', 'Personalizar a identidade visual do telão'],

  // Relatórios, auditoria e configurações
  ['relatorios.ver', 'relatorios', 'Visualizar relatórios'],
  ['relatorios.exportar', 'relatorios', 'Exportar relatórios em PDF, Excel e CSV'],
  ['auditoria.ver', 'auditoria', 'Consultar a trilha de auditoria'],
  ['configuracoes.ver', 'configuracoes', 'Consultar configurações institucionais'],
  ['configuracoes.editar', 'configuracoes', 'Alterar configurações institucionais'],
  ['arquivos.enviar', 'arquivos', 'Enviar imagens e documentos PDF'],
  ['notificacoes.usar', 'notificacoes', 'Consultar notificações do sistema'],

  // Tablet do vereador
  ['tablet.usar', 'tablet', 'Operar o tablet parlamentar (presença, voto, fala)'],
];

export const CHAVES_PERMISSOES = CATALOGO_PERMISSOES.map(([chave]) => chave);

const TODAS = CHAVES_PERMISSOES;
const sem = (...remover) => TODAS.filter((c) => !remover.includes(c));

/**
 * Perfis padrão criados pelo seed base. Podem ser ajustados na tela de Perfis.
 */
export const PERFIS_PADRAO = [
  {
    nome: 'Superadministrador',
    descricao: 'Acesso irrestrito ao sistema, incluindo perfis e permissões.',
    superadmin: true,
    sistema: true,
    permissoes: TODAS,
  },
  {
    nome: 'Administrador',
    descricao: 'Gerencia configurações, usuários, vereadores, sessões, matérias e relatórios.',
    sistema: true,
    permissoes: sem('perfis.gerenciar'),
  },
  {
    nome: 'Presidente',
    descricao: 'Preside a sessão: abre e encerra votações, controla a ordem dos trabalhos e o uso da palavra.',
    sistema: true,
    permissoes: [
      'dashboard.ver',
      'vereadores.ver',
      'partidos.ver',
      'legislaturas.ver',
      'mesa.ver',
      'sessoes.ver',
      'sessoes.operar',
      'sessoes.iniciar',
      'sessoes.suspender',
      'sessoes.retomar',
      'sessoes.encerrar',
      'presenca.gerenciar',
      'materias.ver',
      'pauta.editar',
      'pauta.publicar',
      'votacoes.ver',
      'votacoes.preparar',
      'votacoes.abrir',
      'votacoes.encerrar',
      'votacoes.cancelar',
      'votacoes.desempate',
      'votacoes.impedir',
      'discursos.ver',
      'discursos.gerenciar',
      'discursos.operar',
      'dispositivos.ver',
      'painel.ver',
      'relatorios.ver',
      'relatorios.exportar',
      'arquivos.enviar',
      'notificacoes.usar',
      'tablet.usar',
    ],
  },
  {
    nome: 'Operador do Plenário',
    descricao:
      'Opera a sessão, registra ocorrências, controla presença e inicia procedimentos autorizados. ' +
      'A permissão votacoes.abrir pode ser removida deste perfil para exigir autorização do Presidente.',
    sistema: true,
    permissoes: [
      'dashboard.ver',
      'vereadores.ver',
      'partidos.ver',
      'legislaturas.ver',
      'sessoes.ver',
      'sessoes.operar',
      'sessoes.iniciar',
      'sessoes.suspender',
      'sessoes.retomar',
      'sessoes.encerrar',
      'presenca.gerenciar',
      'materias.ver',
      'pauta.editar',
      'pauta.publicar',
      'votacoes.ver',
      'votacoes.preparar',
      'votacoes.abrir',
      'votacoes.encerrar',
      'votacoes.cancelar',
      'votacoes.impedir',
      'discursos.ver',
      'discursos.gerenciar',
      'discursos.operar',
      'dispositivos.ver',
      'painel.ver',
      'relatorios.ver',
      'relatorios.exportar',
      'arquivos.enviar',
      'notificacoes.usar',
    ],
  },
  {
    nome: 'Secretaria Legislativa',
    descricao: 'Gerencia matérias, pautas, documentos, sessões e tramitação legislativa.',
    sistema: true,
    permissoes: [
      'dashboard.ver',
      'vereadores.ver',
      'partidos.ver',
      'legislaturas.ver',
      'mesa.ver',
      'sessoes.ver',
      'sessoes.criar',
      'sessoes.editar',
      'sessoes.excluir',
      'sessoes.cancelar',
      'materias.ver',
      'materias.criar',
      'materias.editar',
      'materias.excluir',
      'pauta.editar',
      'pauta.publicar',
      'votacoes.ver',
      'discursos.ver',
      'dispositivos.ver',
      'painel.ver',
      'relatorios.ver',
      'relatorios.exportar',
      'arquivos.enviar',
      'notificacoes.usar',
    ],
  },
  {
    nome: 'Vereador',
    descricao: 'Acesso individual pelo tablet parlamentar: presença, pauta, voto e palavra.',
    sistema: true,
    permissoes: ['tablet.usar'],
  },
  {
    nome: 'Cidadão',
    descricao: 'Consulta pública sem autenticação (portal de transparência).',
    sistema: true,
    permissoes: [],
  },
];

export const PERFIS_COM_ACESSO_ADMIN = [
  'Superadministrador',
  'Administrador',
  'Presidente',
  'Operador do Plenário',
  'Secretaria Legislativa',
];
