import { parse } from 'url';
import type { InMemoryMessage, Jwtpayload } from "./types";
import jwt from "jsonwebtoken";
import type WebSocket from "ws";
import { ConversationModel, MessageModel, type ConversationType, type MessageType } from "./db/schema";
import http from "http";
import { WebSocketServer } from "ws";

const JWT_SECRET = process.env.JWT_SECRET;

export let ROOMS: Map<string, Set<WebSocket>> = new Map();

export let MESSAGES: Map<string, InMemoryMessage[]> = new Map();

export function initWss(server: http.Server) {
    const wss = new WebSocketServer({server, path: "/ws"});
    return wss;
}

export function initHandlers(wss: WebSocketServer) {
    wss.on("connection", (ws, req) => {
        const { query } = parse(req.url!, true);
        const jwtToken = query.token as string;
        
        if (!jwtToken) {
            console.log("came here if");
            ws.send(JSON.stringify({
                event: "ERROR",
                data: {
                    message: "Unauthorized or invalid token"
                }
            }));

            ws.close();
            return;
        }

        let payload: Jwtpayload;
        try {
            payload = jwt.verify(jwtToken, JWT_SECRET!) as Jwtpayload;
        } catch (e) {
            console.log("came here catch");
            ws.send(JSON.stringify({
                event: "ERROR",
                data: {
                    message: "Unauthorized or invalid token"
                }
            }));

            ws.close();
            return;
        }

        ws.user = {
        userId: payload!.userId,
        role: payload!.role
        };

        console.log("reached end");
        ws.rooms = new Set();



        ws.on("message", async (data) => {
            let payload;
            try {
                payload = JSON.parse(data.toString());
            } catch (e) {
                ws.send(JSON.stringify({
                    event: "ERROR",
                    data: {
                        "message": "Unknown event"
                    }
                }))
                return;
            }

            const event = payload.event;
            if (!event) {
                ws.send(JSON.stringify({
                    event: "ERROR",
                    data: {
                        "message": "Unknown event"
                    }
                }))
                return;
            }

            if (event == "JOIN_CONVERSATION") {
                let conversationId = payload.data.conversationId;
                if (!conversationId) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Invalid request schema"
                        }
                    }));
                    return;
                    
                }
                
                let [safeToProceed, conversation] = await candidateAgentChecksForConvo(ws, conversationId, false);   
                if (!safeToProceed) {
                    return;
                }
                

                //create room if not exists
                let roomId = `conversation:${conversationId}`;
                let socketList = ROOMS.get(roomId);
                if (!socketList) {
                    socketList = new Set<WebSocket>();
                    ROOMS.set(roomId, socketList);
                }
                socketList.add(ws);

                //if agent then set convo.status = assigned
                if (ws.user!.role == "agent") {
                    conversation = await ConversationModel.findByIdAndUpdate(
                        conversationId,
                        {
                            status: "assigned"
                        },
                        {
                            new: true
                        }
                    )
                }

                //create message-array if not exists
                let messages = MESSAGES.get(conversationId);
                if (!messages) {
                    messages = new Array<InMemoryMessage>();
                    MESSAGES.set(conversationId, messages);
                }

                //add roomId to ws.rooms
                ws.rooms!.add(roomId);

                ws.send(JSON.stringify({
                    "event": "JOINED_CONVERSATION",
                    "data": {
                        "conversationId": conversationId,
                        "status": conversation!.status
                    }
                }))
                
            } else if (event == "SEND_MESSAGE") {
                let conversationId = payload.data.conversationId;
                let content = payload.data.content;

                if (!conversationId || !content) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Invalid request schema"
                        }
                    }));
                    return;
                    
                }
                
                let [safeToProceed, conversation] = await candidateAgentChecksForConvo(ws, conversationId, false);   
                if (!safeToProceed) {
                    return;
                }
                
                //verify socket has joined the room
                let roomId = `conversation:${conversationId}`;
                let socketList = ROOMS.get(roomId);
                if (!socketList) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "You must join the conversation first"
                        }
                    }));
                    return;
                }
                let isSocketJoined = socketList.has(ws);
                if (!isSocketJoined) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "You must join the conversation first"
                        }
                    }));
                    return;
                }

                //create message and appedn to MESSAGES map
                let message: InMemoryMessage = {
                    senderId: ws.user!.userId,
                    senderRole: ws.user!.role,
                    content: content,
                    createdAt: new Date().toISOString()
                }
                let messages = MESSAGES.get(conversationId);
                if (!messages) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Not allowed to access this conversation"
                        }
                    }));
                    return;
                }
                messages.push(message);
                MESSAGES.set(conversationId, messages);

                //broadcast-message
                for (const socket of socketList) {
                    if (socket.user!.userId != ws.user!.userId) {
                        socket.send(JSON.stringify({
                            "event": "NEW_MESSAGE",
                            "data": {
                                "conversationId": conversationId,
                                "senderId": message.senderId,
                                "senderRole": message.senderRole,
                                "content": message.content,
                                "createdAt": message.createdAt
                            }
                        }));
                    }
                }

                console.log("WS MSG: " + JSON.stringify(MESSAGES.get(conversationId)));
                console.log("WS CONVO STATUS: " + conversation?.status);

            } else if (event == "LEAVE_CONVERSATION") {
                let conversationId = payload.data.conversationId;
                if (!conversationId) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Invalid request schema"
                        }
                    }));
                    return;
                    
                }
                
                let [safeToProceed, conversation] = await candidateAgentChecksForConvo(ws, conversationId, false);   
                if (!safeToProceed) {
                    return;
                }

                //verify socket has joined the room
                let roomId = `conversation:${conversationId}`;
                let socketList = ROOMS.get(roomId);
                if (!socketList) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Not allowed to access this conversation"
                        }
                    }));
                    return;
                }
                let isSocketJoined = socketList.has(ws);
                if (!isSocketJoined) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Not allowed to access this conversation"
                        }
                    }));
                    return;
                }
                
                //remove socket from room
                ws.rooms!.delete(roomId);
                socketList.delete(ws);
                if (socketList.size == 0) {
                    ROOMS.delete(roomId);
                }

               ws.send(JSON.stringify({
                    "event": "LEFT_CONVERSATION",
                    "data": {
                        "conversationId": conversationId
                    }
                }));

            } else if (event == "CLOSE_CONVERSATION") {
                let conversationId = payload.data.conversationId;
                if (!conversationId) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Invalid request schema"
                        }
                    }));
                    return;
                    
                }

                let [safeToProceed, conversation] = await candidateAgentChecksForConvo(ws, conversationId, true);   
                if (!safeToProceed) {
                    return;
                }
                
                if (conversation!.status == "open") {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Conversation not yet assigned"
                        }
                    }));
                    return;
                } else if (conversation!.status == "closed") {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Conversation already closed"
                        }
                    }));
                    return;
                }

                 //verify socket has joined the room
                let roomId = `conversation:${conversationId}`;
                let socketList = ROOMS.get(roomId);
                if (!socketList) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Not allowed to access this conversation"
                        }
                    }));
                    return;
                }
                let isSocketJoined = socketList.has(ws);
                if (!isSocketJoined) {
                    ws.send(JSON.stringify({
                        "event": "ERROR",
                        "data": {
                            "message": "Not allowed to access this conversation"
                        }
                    }));
                    return;
                }

                //save all in-memory messages to db
                let messageList = MESSAGES.get(conversationId);
                if (!messageList) {
                    return;
                }
                let dbMessages = messageList.map(m => {
                    return {
                        createdAt: new Date(m.createdAt),
                        conversationId: conversationId,
                        senderRole: m.senderRole,
                        senderId: m.senderId,
                        content: m.content
                    }
                })
                await MessageModel.insertMany(dbMessages);

                //update convo status to closed in db
                await ConversationModel.findByIdAndUpdate(
                    conversationId,
                    {
                        status: "closed"
                    }
                )

                //broadcast closure message
                for (const socket of socketList) {
                    if (socket.user!.userId != ws.user!.userId) {
                        socket.send(JSON.stringify({
                            "event": "CONVERSATION_CLOSED",
                            "data": {
                                "conversationId": conversationId
                            }
                        }));
                    }
                }

                //remove all sockets from room
                for (const socket of socketList) {
                    socket.rooms!.delete(roomId);
                }

                //delete room from ROOMS map
                ROOMS.delete(roomId);

                //delete in memory messages for this convo
                MESSAGES.delete(conversationId);

            } else if (event == "DEBUG") {
                console.log(ROOMS);
                console.log(MESSAGES);
                console.log(ws.rooms);
                console.log(JSON.stringify(ws.user));

            } else {
                ws.send(JSON.stringify({
                    event: "ERROR",
                    data: {
                        "message": "Unknown event"
                    }
                }))
            }
        })




        ws.on("close", async () => {
            for (const roomId of ws.rooms!) {
                let socketList = ROOMS.get(roomId);
                if (socketList == undefined || socketList == null || socketList.size == 0) {
                    continue;
                }
                socketList.delete(ws);
                if (socketList.size == 0) {
                    ROOMS.delete(roomId);
                }
            }
        })
    });
}

async function candidateAgentChecksForConvo(ws: WebSocket, conversationId: string, allowAgentOnly: boolean): Promise<[boolean, ConversationType | null]> {
    if (allowAgentOnly && ws.user!.role != "agent") {
        ws.send(JSON.stringify({
            "event": "ERROR",
            "data": {
                "message": "Forbidden for this role"
            }
        }));
        return [false, null];
    } 
    
    if (ws.user!.role != "candidate" && ws.user!.role != "agent") {
        ws.send(JSON.stringify({
            "event": "ERROR",
            "data": {
                "message": "Forbidden for this role"
            }
        }));
        return [false, null];
    }

    //check conversation exists, candidate owns the convo, agent in asigned to convo
    let conversation = await ConversationModel.findOne({
        _id: conversationId
    });

    if (!conversation ||
        (ws.user!.role == "candidate" && conversation.candidateId?.toString() != ws.user!.userId) || 
        (ws.user!.role == "agent" && conversation.agentId?.toString() != ws.user!.userId)
    ) {
        ws.send(JSON.stringify({
            "event": "ERROR",
            "data": {
                "message": "Not allowed to access this conversation"
            }
        }));
        return [false, null];
    }   

    if (conversation.status == "closed") {
        ws.send(JSON.stringify({
            "event": "ERROR",
            "data": {
                "message": "Conversation already closed"
            }
        }));
        return [false, null];
    }

    return [true, conversation as ConversationType];
}


//{_id: {$nin: [ObjectId('695d43ce804bb4e6a96e5108'), ObjectId('695d4cab2482472e3bfc2141'), ObjectId('695d653cd921e1906ace6cc6'), ObjectId('695d5e38b4a0f8e24e0c653f')]}}