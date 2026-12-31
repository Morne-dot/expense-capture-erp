import { V3SwarmConfig, SwarmConfig, DomainConfig, PhaseConfig, GitHubConfig, LoggingConfig } from './shared/types';

export interface V3SwarmConfig extends SwarmConfig {
  name: string;
  version: string;
  description: string;
  domains: DomainConfig[];
  phases: PhaseConfig[];
  performance: PerformanceTargets;
  github: GitHubConfig;
  logging: LoggingConfig;
}

export interface DomainConfig {
  domain: AgentDomain;
  agents: string[];
  priority: number;
  parallelExecution: boolean;
}

export interface PhaseConfig {
  id: PhaseId;
  name: string;
  weeks: [number, number];
  activeDomains: AgentDomain[];
  prerequisites: PhaseId[];
}

export interface GitHubConfig {
  enabled: boolean;
  repository: string;
  issueLabels: Record<string, string>;
  autoReply: boolean;
  replyInterval: number;
}

export interface LoggingConfig {
  level: 'debug' | 'info' | 'warn' | 'error';
  format: 'json' | 'pretty';
  output: 'console' | 'file' | 'both';
  filePath: string;
}

// =============================================================================
// OCR Expense ERP Swarm Configuration
// =============================================================================

export const ocrExpenseSwarmConfig: V3SwarmConfig = {
  // Core SwarmConfig
  topology: 'hierarchical-mesh',
  maxAgents: 15,
  messageTimeout: 30000,
  retryAttempts: 3,
  healthCheckInterval: 5000,
  loadBalancingStrategy: 'capability-match',

  // V3 Extensions
  name: 'ocr-expense-swarm',
  version: '1.0.0',
  description: '15-agent hierarchical mesh swarm for OCR expense ERP system',

  // Domain Configuration
  domains: [
    {
      domain: 'security',
      agents: ['agent-2', 'agent-3', 'agent-4'],
      priority: 1,
      parallelExecution: true
    },
    {
      domain: 'core',
      agents: ['agent-1', 'agent-5', 'agent-6', 'agent-7', 'agent-8'],
      priority: 2,
      parallelExecution: true
    },
    {
      domain: 'integration',
      agents: ['agent-10', 'agent-11', 'agent-12'],
      priority: 3,
      parallelExecution: true
    },
    {
      domain: 'quality',
      agents: ['agent-13'],
      priority: 2,
      parallelExecution: false
    },
    {
      domain: 'performance',
      agents: ['agent-14'],
      priority: 4,
      parallelExecution: false
    },
    {
      domain: 'deployment',
      agents: ['agent-15'],
      priority: 5,
      parallelExecution: false
    }
  ],

  // Phase Configuration
  phases: [
    {
      id: 'phase-1-foundation',
      name: 'Foundation',
      weeks: [1, 2],
      activeDomains: ['security', 'core'],
      prerequisites: []
    },
    {
      id: 'phase-2-ocr-core',
      name: 'OCR Core Systems',
      weeks: [3, 6],
      activeDomains: ['core', 'quality'],
      prerequisites: ['phase-1-foundation']
    },
    {
      id: 'phase-2-integration',
      name: 'ERP Integration',
      weeks: [7, 9],
      activeDomains: ['integration', 'quality', 'performance'],
      prerequisites: ['phase-2-ocr-core']
    },
    {
      id: 'phase-3-release',
      name: 'Release & Optimization',
      weeks: [10, 12],
      activeDomains: ['security', 'core', 'integration', 'quality', 'performance', 'deployment'],
      prerequisites: ['phase-2-integration']
    }
  ],

  // Performance Targets
  performance: {
    agentCoordination: 100,
    consensus: 100,
    messageThroughput: 1000,
    taskCompletion: 100,
    memoryEfficiency: 75,
    cpuUtilization: 85
  },

  // GitHub Integration
  github: {
    enabled: true,
    repository: 'your-company/ocr-expense-erp',
    issueLabels: {
      'ocr-1': 'ocr:ocr-1',
      'ocr-2': 'ocr:ocr-2',
      'expense-1': 'expense:expense-1',
      'expense-2': 'expense:expense-2',
      'tdd': 'tdd:london',
      'benchmark': 'benchmark',
      'security': 'security:critical'
    },
    autoReply: true,
    replyInterval: 3600000
  },

  // Logging Configuration
  logging: {
    level: 'info',
    format: 'pretty',
    output: 'console',
    filePath: './logs/ocr-expense-swarm.log'
  }
};

export function createCustomConfig(overrides: Partial<V3SwarmConfig>): V3SwarmConfig {
  return {
    ...ocrExpenseSwarmConfig,
    ...overrides,
    performance: {
      ...ocrExpenseSwarmConfig.performance,
      ...overrides.performance
    },
    github: {
      ...ocrExpenseSwarmConfig.github,
      ...overrides.github
    },
    logging: {
      ...ocrExpenseSwarmConfig.logging,
      ...overrides.logging
    }
  }
}