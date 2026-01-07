import mongoose, { type InferSchemaType } from "mongoose";


const Schema = mongoose.Schema;
const ObjectId = Schema.ObjectId;

enum Role {
  admin = 'admin', 
  supervisor = 'supervisor', 
  agent = 'agent', 
  candidate = 'candidate'
}

enum Status {
  open = 'open',
  assigned = 'assigned',
  closed = 'closed'
}

const User = new Schema({
  name: String,
  email: {type: String, unique: true},
  password: String,
  role: { 
    type: String, 
    enum: Object.values(Role),
    required: true 
  },
  supervisorId: {type: ObjectId, required: false}
})

const Conversation =  new Schema({
    candidateId: ObjectId,
    agentId: ObjectId,
    supervisorId: ObjectId,
    status: { 
        type: String, 
        enum: Object.values(Status),
        required: true 
    },
    createdAt: {type: Date, default: Date.now}
})

const Message = new Schema({
    conversationId: ObjectId,
    senderId: ObjectId,
    senderRole: { 
        type: String, 
        enum: Object.values(Role),
        required: true 
    },
    content: String,
    createdAt: {type: Date, default: Date.now}
})

export type UserType = InferSchemaType<typeof User>;
export type ConversationType = InferSchemaType<typeof Conversation>;
export type MessageType = InferSchemaType<typeof Message>;


export const UserModel = mongoose.model('users', User);
export const ConversationModel = mongoose.model('conversations', Conversation);
export const MessageModel = mongoose.model('messages', Message);