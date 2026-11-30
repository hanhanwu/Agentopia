export type AgentId = 'personal-assistant' | 'bookings-service';
export type AgentAccent = 'user-white' | 'orange';

export type Agent = {
  id: AgentId;
  name: string;
  role: string;
  shortRole: string;
  accent: AgentAccent;
};

export const agents: Record<AgentId, Agent> = {
  'personal-assistant': {
    id: 'personal-assistant',
    name: 'Mochi',
    role: 'Your personal assistant',
    shortRole: 'Personal Agent',
    accent: 'user-white',
  },
  'bookings-service': {
    id: 'bookings-service',
    name: 'Bookings',
    role: 'Meeting scheduling agent',
    shortRole: 'Service Agent',
    accent: 'orange',
  },
};
