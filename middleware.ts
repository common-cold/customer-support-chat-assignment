import type {Request ,NextFunction, Response } from "express";
import type { Jwtpayload } from "./types";
import jwt from "jsonwebtoken";

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
    const JWT_SECRET = process.env.JWT_SECRET;
    
    const header = req.headers.authorization;
    if (!header) {
        return res.status(401).json({
            "success": false,
            "error": "Unauthorized, token missing or invalid"
        });
    }

    const jwtToken = header!.split(" ")[1];
    let payload: Jwtpayload;
    try {
        payload = jwt.verify(jwtToken, JWT_SECRET!) as Jwtpayload;
    } catch (e) {
        return res.status(401).json({
            "success": false,
            "error": "Unauthorized, token missing or invalid"
        });
    }

    (req as any).userId = payload!.userId;
    (req as any).role = payload!.role;

    next();
}