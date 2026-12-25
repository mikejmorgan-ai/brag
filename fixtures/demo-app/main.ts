import { startDemoApp } from "./server.ts";
const { DEMO_EMAIL: email, DEMO_PASSWORD: password } = process.env;
const app = await startDemoApp(Number(process.env.PORT ?? 4600), email && password ? { email, password } : undefined);
console.log(`Fixture app (development only): ${app.origin}`);
