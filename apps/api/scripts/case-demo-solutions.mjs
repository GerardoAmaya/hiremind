#!/usr/bin/env node
/**
 * Escribe las soluciones de candidato de los CASE de muestra (F4.5b) en demo-solutions/:
 * respuestas JSON (validan contra los esquemas de entrega y sacan 100 con scoreCaseAnswers) y el
 * Excel de trabajo con fórmulas para probar la subida de evidencia. Usa el código compilado.
 *
 * Uso: pnpm --filter @hiremind/api build && node apps/api/scripts/case-demo-solutions.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDemoSolutions } from '../dist/challenge/case/demo-solutions.js';

const root = resolve(import.meta.dirname, '../../../demo-solutions');
const solutions = await buildDemoSolutions();

for (const [dir, solution] of [
  ['accounting-la-ceiba', solutions.accounting],
  ['audit-el-roble', solutions.audit],
]) {
  const target = resolve(root, dir);
  mkdirSync(target, { recursive: true });
  writeFileSync(resolve(target, 'answers.json'), `${JSON.stringify(solution.answers, null, 2)}\n`);
  writeFileSync(resolve(target, 'working.xlsx'), solution.workbook);
  console.log(`demo-solutions/${dir}: answers.json, working.xlsx`);
}
