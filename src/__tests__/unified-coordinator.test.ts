import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { UnifiedSwarmCoordinator, createUnifiedSwarmCoordinator } from '../src/unified-coordinator.js';
import { AgentState, TaskDefinition, TaskType, TaskPriority, AgentType } from '../src/types.js';

function createAgentState(name: string): Omit<AgentState, 'id'> {
  return {
    name,
    type: 'coder' as AgentType,
    status: 'idle',
    capabilities: { languages: [], frameworks: [], domains: [], tools: [], maxConcurrentTasks: 1, reliability: 1 },
    metrics: { tasksCompleted: 0, tasksFailed: 0, avgTaskDurationMs: 0, successRate: 1, cpuUsage: 0, memoryUsageMb: 0, messagesProcessed: 0 },
    workload: 0,
    health: 1.0,
    lastHeartbeat: new Date(),
    topologyRole: 'worker',
    connections: [],
  };
}

function createTask(name: string): Omit<TaskDefinition, 'id' | 'status' | 'createdAt'> {
  return {
    type: 'coding' as TaskType,
    name,
    description: 'test',
    priority: 'normal' as TaskPriority,
    dependencies: [],
    input: {},
    output: undefined,
    createdAt: new Date(),
    startedAt: undefined,
    completedAt: undefined,
    timeoutMs: 10000,
    retries: 0,
    maxRetries: 3,
    metadata: {},
  };
}

describe('UnifiedSwarmCoordinator', () => {
  let coordinator: UnifiedSwarmCoordinator;

  beforeEach(async () => {
    coordinator = createUnifiedSwarmCoordinator({
      topology: { type: 'hierarchical', maxAgents: 15 },
      consensus: { algorithm: 'raft', threshold: 0.66, timeoutMs: 5000, maxRounds: 5, requireQuorum: true },
      messageBus: { maxQueueSize: 1000, processingIntervalMs: 10, ackTimeoutMs: 5000, retryAttempts: 3, enablePersistence: false, compressionEnabled: false },
      maxAgents: 15,
      maxTasks: 100,
      heartbeatIntervalMs: 1000,
      healthCheckIntervalMs: 2000,
      taskTimeoutMs: 10000,
      autoScaling: false,
      autoRecovery: false,
    });
    await coordinator.initialize();
  });

  afterEach(async () => {
    await coordinator.shutdown();
  });

  it('initializes and reports running status', async () => {
    const status = coordinator.getStatus();
    expect(status.status).toBe('running');
    expect(status.topology).toBe('hierarchical');
  });

  it('exposes all five domain configs', () => {
    const configs = coordinator.getDomainConfigs();
    expect(configs.size).toBe(5);
    for (const domain of ['queen', 'security', 'core', 'integration', 'support'] as const) {
      expect(configs.get(domain)).toBeDefined();
    }
  });

  it('registers agents up to cap then rejects beyond', async () => {
    for (let i = 0; i < 15; i++) await coordinator.registerAgent(createAgentState(`agent-${i}`));
    expect(coordinator.getAllAgents().length).toBe(15);
    await expect(coordinator.registerAgent(createAgentState('overflow'))).rejects.toThrow(/Maximum agents/);
  });

  it('unregisters an agent', async () => {
    const id = await coordinator.registerAgent(createAgentState('temp'));
    expect(coordinator.getAgent(id)).toBeDefined();
    await coordinator.unregisterAgent(id);
    expect(coordinator.getAgent(id)).toBeUndefined();
  });

  it('submits a task and assigns to an idle agent', async () => {
    await coordinator.registerAgent(createAgentState('worker'));
    const taskId = await coordinator.submitTask(createTask('t1'));
    const task = coordinator.getTask(taskId);
    expect(task).toBeDefined();
    expect(task!.status).toBe('assigned');
  });

  it('cancels a pending task', async () => {
    await coordinator.registerAgent(createAgentState('worker'));
    const taskId = await coordinator.submitTask(createTask('cancel-me'));
    await coordinator.cancelTask(taskId);
    expect(coordinator.getTask(taskId)!.status).toBe('cancelled');
  });

  it('rejects task submission past maxTasks', async () => {
    const small = createUnifiedSwarmCoordinator({
      topology: { type: 'mesh', maxAgents: 2 },
      consensus: { algorithm: 'gossip', threshold: 0.5, timeoutMs: 1000, maxRounds: 3, requireQuorum: false },
      messageBus: { maxQueueSize: 100, processingIntervalMs: 10, ackTimeoutMs: 1000, retryAttempts: 1, enablePersistence: false, compressionEnabled: false },
      maxAgents: 2,
      maxTasks: 2,
      heartbeatIntervalMs: 1000,
      healthCheckIntervalMs: 2000,
      taskTimeoutMs: 10000,
      autoScaling: false,
      autoRecovery: false,
    });
    try {
      await small.initialize();
      await small.submitTask(createTask('task-1'));
      await small.submitTask(createTask('task-2'));
      await expect(small.submitTask(createTask('overflow'))).rejects.toThrow(/Maximum tasks/);
    } finally {
      await small.shutdown();
    }
  });

  it('pauses and resumes', async () => {
    await coordinator.pause();
    expect(coordinator.getStatus().status).toBe('paused');
    await coordinator.resume();
    expect(coordinator.getStatus().status).toBe('running');
  });

  it('assigns an agent domain by number', () => {
    expect(coordinator.getAgentDomain(1)).toBe('queen');
    expect(coordinator.getAgentDomain(2)).toBe('security');
    expect(coordinator.getAgentDomain(5)).toBe('core');
    expect(coordinator.getAgentDomain(10)).toBe('integration');
    expect(coordinator.getAgentDomain(13)).toBe('support');
  });

  it('is healthy while running', () => {
    expect(coordinator.isHealthy()).toBe(true);
  });

  it('emits swarm.stopped on shutdown', async () => {
    const stopped = vi.fn();
    coordinator.on('swarm.stopped', stopped);
    await coordinator.shutdown();
    expect(stopped).toHaveBeenCalledTimes(1);
  });
});
