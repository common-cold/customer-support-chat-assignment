import express from "express";
import { WebSocketServer } from "ws";
import http from 'http';
import mongoose, { isValidObjectId } from "mongoose"; 
import { authMiddleware } from "./middleware";
import type { AnalyticsGroup, AssignConversation, CreateConversation, InMemoryMessage, Jwtpayload, Login, SignUp } from "./types";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { ConversationModel, MessageModel, UserModel } from "./db/schema";
import { initHandlers, initWss, MESSAGES } from "./websocket";
import { parse } from "url";
import type WebSocket from "ws";
import {z} from "zod";
import { signupSchema } from "./zod";

const JWT_SECRET = process.env.JWT_SECRET;


const DATABSE_URL = process.env.DATABASE_URL;
await mongoose.connect(DATABSE_URL!);

export const app = express();
app.use(express.json());


app.post("/auth/signup", async (req, res) => {
    const body: SignUp = req.body;
    const result = signupSchema.safeParse(body);
    if(!result.success) {
        return res.status(400).json({
            success: false,
            error: "Invalid request schema"
        }); 
    }

    const hashedPassword = await bcrypt.hash(body.password, 1);

   
    try {
        if (body.role == "agent") {
            if (!body.supervisorId) {
               return res.status(400).json({
                    success: false,
                    error: "Invalid request schema"
                }); 
            }

            if (!isValidObjectId(body.supervisorId)) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid request schema"
                });
            }

            const supervisor = await UserModel.findOne(
                {
                    _id: body.supervisorId!
                }
            )

            if (!supervisor) {
                return res.status(404).json({
                    success: false,
                    error: "Supervisor not found"
                }); 
            }

            if (supervisor.role != "supervisor") {
                return res.status(400).json({
                    success: false,
                    error: "Invalid supervisor role"
                }); 
            }
        }

        
    

        const user = await UserModel.create({
            name: body.name,
            email: body.email,
            password: hashedPassword,
            role: body.role,
            supervisorId: body.role == "agent" ? body.supervisorId : null
        });

        return res.status(201).json({
            success: true,
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (e) {
        return res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.post("/auth/login", async (req, res) => {
    const body: Login = req.body;
    try {
        const user = await UserModel.findOne({
            email: body.email
        });

        if (!user) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        const isMatch = await bcrypt.compare(body.password, user.password!);
         if (!isMatch) {
            return res.status(401).json({
                success: false,
                error: "Unauthorized, token missing or invalid"
            });
        }

        const jwtpayload: Jwtpayload = {
            userId: user.id,
            role: user.role
        }

        const token = jwt.sign(JSON.stringify(jwtpayload), JWT_SECRET!);

        return res.status(200).json({
            success: true,
            data: {
                token: token
            }
        });
    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.get("/auth/me", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;

        const user = await UserModel.findOne({
            _id: userId
        });

        if (!user) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        return res.status(200).json({
            success: true,
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.post("/conversations", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;
        const body: CreateConversation = req.body

        if (role != "candidate") {
            return res.status(403).json({
                success: false,
                error: "Forbidden, insufficient permissions"
            });
        }

        const candidate = await UserModel.findOne({
            _id: userId
        });

        if (!candidate) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        //checl if this candiate have opened convos
        const convoList = await ConversationModel.find({
            candidateId: candidate.id,
            status: "open"
        });

        // console.log(convoList);

        if(convoList.length > 0) {
            return res.status(409).json({
                success: false,
                error: "Candidate already has an active conversation"
            });
        }

        const conversation = await ConversationModel.create({
            candidateId: candidate.id,
            supervisorId: body.supervisorId,
            status: "open",
            createdAt: new Date()
        })

        return res.status(201).json({
            success: true,
            data: {
                _id: conversation.id,
                status: conversation.status,
                supervisorId: conversation.supervisorId
            }
        });

    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.post("/conversations/:id/assign", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;
        const body: AssignConversation = req.body
        const conversationId = req.params.id;

        if (role != "supervisor") {
            return res.status(403).json({
                success: false,
                error: "Need to be supervisor"
            });
        }

        //check conversation exists and is open
        let conversation = await ConversationModel.findOne({
            _id: conversationId
        });

        if (!conversation) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found"
            });
        }

        if (conversation.status == "closed") {
             return res.status(400).json({
                success: false,
                error: "Conversation already closed"
            });
        }

        //check supervisor exists
        const supervisor = await UserModel.findOne({
            _id: userId
        });

        if (!supervisor) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        //check this conversation belongs to this supervisor
        if (conversation.supervisorId?.toString() != supervisor.id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Ypu do not own this convo"
            });
        }

        //check agent exists and if this agent belongs to this supervisor
        const agent = await UserModel.findOne({
            _id: body.agentId,
            role: "agent"
        });

        if (!agent) {
            return res.status(404).json({
                success: false,
                error: "Agent not found"
            });
        }

        if (agent.supervisorId!.toString() != supervisor.id.toString()) {
            return res.status(403).json({
                success: false,
                error: "Agent doesn't belong to you"
            });
        }

        conversation = await ConversationModel.findOneAndUpdate(
            {
                _id: conversationId
            },
            {
                agentId: agent.id
            },
            {new: true}
        );

        return res.status(200).json({
            success: true,
            data: {
                conversationId: conversation!.id,
                agentId: conversation!.agentId,
                supervisorId: conversation!.supervisorId
            }
        });

    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.get("/conversations/:id", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;
        const conversationId = req.params.id;

        const user = await UserModel.findOne({
            _id: userId
        });

        if (!user) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        //check conversation exists and is open
        const conversation = await ConversationModel.findOne({
            _id: conversationId
        });

        if (!conversation) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found"
            });
        }

        if ((role == "candidate" && conversation.candidateId?.toString() != userId) || 
            (role == "agent" && conversation.agentId?.toString() != userId) ||
            (role == "supervisor" && conversation.supervisorId?.toString() != userId)
        ) {
            return res.status(403).json({
                success: false,
                error: "Conversation does not belong to you"
            });
        } 

        let messageList: InMemoryMessage[] = [];
        if (conversation.status == "closed") {
            messageList = await MessageModel.find({
                conversationId: conversation.id
            }, {
                _id: 0,
                senderId: 1,
                senderRole: 1,
                content: 1,
                createdAt: 1
            }); 
        } else {
            const inMemoryMessageList = MESSAGES.get(conversationId);
            if (!inMemoryMessageList || inMemoryMessageList == undefined || inMemoryMessageList.length == 0) {
                messageList = [];
            } else {
                messageList = inMemoryMessageList!;
            }
        }


        return res.status(200).json({
            success: true,
            data: {
                _id: conversation.id,
                status: conversation.status,
                agentId: conversation.agentId,
                supervisorId: conversation.supervisorId,
                candidateId: conversation.candidateId,
                messages: messageList
            }
        });

    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.post("/conversations/:id/close", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;
        const conversationId = req.params.id;

        if (role != "admin" && role != "supervisor") {
            return res.status(403).json({
                success: false,
                error: "Your are not authorised"
            });
        }

        const user = await UserModel.findOne({
            _id: userId
        });

        if (!user) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        //check conversation exists and is open
        let conversation = await ConversationModel.findOne({
            _id: conversationId
        });

        if (!conversation) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found"
            });
        }

        if (conversation.status != "open") {
            return res.status(400).json({
                success: false,
                error: "Conversation already closed"
            });
        }
 
        if (role == "supervisor" && conversation.supervisorId?.toString() != userId) {
            return res.status(403).json({
                success: false,
                error: "Conversation does not belong to you"
            });
        } 

        conversation = await ConversationModel.findOneAndUpdate(
            {
                _id: conversation.id
            },
            {
                status: "closed"
            },
            {new: true}
        );

          return res.status(200).json({
            success: true,
            data: {
                conversationId: conversation!.id,
                status: conversation!.status
            }
        });

    } catch (e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }
});

app.get("/admin/analytics", authMiddleware, async (req, res) => {
    try {
        const userId = (req as any).userId;
        const role = (req as any).role;

        if (role != "admin") {
            return res.status(403).json({
                success: false,
                error: "Your are not authorised"
            });
        }

        const user = await UserModel.findOne({
            _id: userId
        });

        if (!user) {
            return res.status(400).json({
                success: false,
                error: "User does not exist"
            });
        }

        const supervisorList = await UserModel.find({
            role: "supervisor"
        });

        if (supervisorList.length == 0) {
            return res.status(200).json({
                success: true,
                data: []
            })    
        }

        let data: AnalyticsGroup[] = [];
        for (const supervisor of supervisorList) {
            let convosHandled = 0;

            const agentList = await UserModel.find({
                supervisorId: supervisor.id,
                role: "agent"
            });

            if (agentList.length == 0) {
                data.push({
                    supervisorId: supervisor.id,
                    supervisorName: supervisor.name!,
                    agents: 0,
                    conversationsHandled: 0
                });
                continue;
            }

            for (const agent of agentList) {
                const agentConvoCount = await ConversationModel.countDocuments({
                    agentId: agent.id,
                    status: "closed"
                });

                convosHandled = convosHandled + agentConvoCount;
            }

            data.push({
                supervisorId: supervisor.id,
                supervisorName: supervisor.name!,
                agents: agentList.length,
                conversationsHandled: convosHandled
            });
        }

        return res.status(200).json({
            success: true,
            data: data
        })    

    } catch(e) {
        res.status(500).json({
            success: false,
            error: JSON.stringify(e)
        });
    }

});


const server = http.createServer(app);
const wss = initWss(server);
console.log("Init Ws Server");

initHandlers(wss);
console.log("Init Ws Handlers");


server.listen(3000);