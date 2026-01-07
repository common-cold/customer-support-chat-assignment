export type Role = "admin" | "supervisor" | "agent" | "candidate";


export interface Jwtpayload {
    userId: string,
    role: Role
}

export interface SignUp {
    name: string,
    email: string,
    password: string,
    role: Role,
    supervisorId?: string
}

export interface Login {
    email: string,
    password: string
}

export interface CreateConversation {
    supervisorId: string
}

export interface AssignConversation {
    agentId: string
}

export type AnalyticsGroup = {
    supervisorId: string,
    supervisorName: string,
    agents: number,
    conversationsHandled: number
}

export type InMemoryMessage = {
    senderId: string,
    senderRole: string,
    content: string,
    createdAt: string
}