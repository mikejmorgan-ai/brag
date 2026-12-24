import { startDemoApp } from "./server.ts";
const app = await startDemoApp(Number(process.env.PORT ?? 4600));
console.log(`Fixture app (development only): ${app.origin}`);
