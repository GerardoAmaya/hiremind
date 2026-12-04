-- Modo de evaluación TECHNICAL_INTERVIEW (1/3). Solo agrega valores a enums existentes y un enum
-- nuevo (compatible hacia atrás). Va en su propia migración: un valor nuevo de enum no se puede
-- usar en la misma transacción en que se agrega.

-- La entrevista técnica por voz es una etapa nueva (BEHAVIORAL -> TECHNICAL -> EVALUATING).
ALTER TYPE "InterviewStatus" ADD VALUE IF NOT EXISTS 'TECHNICAL' BEFORE 'EVALUATING';

-- Y un tipo de ronda nuevo (la ronda de voz con el entrevistador técnico).
ALTER TYPE "RoundType" ADD VALUE IF NOT EXISTS 'TECHNICAL';

-- CreateEnum
CREATE TYPE "EvaluationMode" AS ENUM ('CHALLENGE', 'TECHNICAL_INTERVIEW');
