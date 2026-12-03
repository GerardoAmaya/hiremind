/**
 * CVs de demo en formato Harvard (una página, serif, secciones con regla, logros con métricas).
 *
 * Personas, empresas y proyectos son ficticios; correos en example.com. Las universidades son
 * reales solo como contexto académico. Se generan con pdf-lib y fuentes estándar (Times), que
 * cubren acentos, ñ, ¿ y ¡ en WinAnsi.
 *
 * Uso suelto para revisar el diseño: `node scripts/demo-cvs.mjs <carpeta>` escribe los PDF ahí.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const PAGE = { width: 612, height: 792 };
const MARGIN = { x: 54, top: 50, bottom: 46 };
const INK = rgb(0.08, 0.08, 0.1);
const RULE = rgb(0.25, 0.25, 0.28);

/** Contenido. `lang` decide los títulos de sección. */
export const DEMO_CVS = {
  candidato1: {
    lang: 'es',
    name: 'Valeria Castillo Rivas',
    contact: [
      'San Salvador, El Salvador',
      'valeria.castillo@example.com',
      '+503 7000-0101',
      'github.com/vcastillo-example',
    ],
    sections: [
      {
        key: 'education',
        entries: [
          {
            org: 'Universidad Centroamericana José Simeón Cañas (UCA)',
            place: 'San Salvador, El Salvador',
            role: 'Ingeniería Informática. CUM 8.7/10, mención honorífica',
            dates: '2015 – 2020',
            bullets: [
              'Tesis: “Procesamiento idempotente de eventos de pago en arquitecturas orientadas a colas” (nota 9.5).',
              'Instructora de Bases de Datos II durante dos ciclos (120 estudiantes).',
            ],
          },
        ],
      },
      {
        key: 'experience',
        entries: [
          {
            org: 'Cuscatlán Pay',
            place: 'San Salvador · remoto',
            role: 'Senior Backend Engineer',
            dates: 'mar 2023 – actualidad',
            bullets: [
              'Bajé la latencia p95 de la API de cobros de 420 ms a 140 ms con índices compuestos en PostgreSQL, caché en Redis y consultas N+1 eliminadas.',
              'Diseñé el procesamiento idempotente de webhooks con BullMQ: 1.2 M eventos/día, cero cobros duplicados en 18 meses.',
              'Lideré la migración de Express a NestJS + Prisma en 14 servicios; la cobertura de tests subió de 48 % a 86 %.',
              'Implementé aislamiento por comercio con Row Level Security y auditoría; pasamos la revisión PCI DSS sin hallazgos altos.',
              'Mentora de 3 desarrolladores junior; dos fueron promovidos en menos de un año.',
            ],
          },
          {
            org: 'Nimbus Logística',
            place: 'Santa Tecla, El Salvador',
            role: 'Backend Developer',
            dates: 'ene 2020 – feb 2023',
            bullets: [
              'Construí la API de rastreo de envíos (Node.js, TypeScript, PostgreSQL) usada por 40 000 clientes al mes.',
              'Automaticé el despliegue con GitHub Actions y Docker; los releases pasaron de semanales a diarios.',
              'Agregué trazas con OpenTelemetry y alertas en Grafana; el tiempo medio de resolución de incidentes bajó 55 %.',
            ],
          },
        ],
      },
      {
        key: 'projects',
        entries: [
          {
            org: 'idem-kit (proyecto de código abierto)',
            place: 'github.com/vcastillo-example/idem-kit',
            role: 'Autora y mantenedora',
            dates: '2022 – actualidad',
            bullets: [
              'Librería TypeScript de llaves de idempotencia para APIs HTTP con adaptadores para Redis y PostgreSQL; 1.4 k estrellas.',
            ],
          },
          {
            org: 'Comunidad Node.js El Salvador',
            place: 'San Salvador',
            role: 'Organizadora y ponente',
            dates: '2021 – actualidad',
            bullets: [
              'Charla “Colas que no pierden mensajes” en el meetup anual (300 asistentes).',
            ],
          },
        ],
      },
      {
        key: 'skills',
        lines: [
          ['Lenguajes', 'TypeScript, JavaScript, SQL, Python, Bash'],
          [
            'Backend',
            'Node.js, NestJS, Express, Prisma, PostgreSQL, Redis, BullMQ, REST, OpenAPI, gRPC',
          ],
          [
            'Infraestructura',
            'Docker, GitHub Actions, Google Cloud Run, AWS (SQS, RDS), Terraform',
          ],
          ['Calidad', 'Vitest, Jest, testcontainers, OWASP ASVS, OpenTelemetry, Grafana'],
          ['Idiomas', 'Español (nativo), inglés (B2, TOEFL iBT 94)'],
          ['Intereses', 'Ajedrez, senderismo en volcanes, fotografía analógica'],
        ],
      },
    ],
  },

  candidato2: {
    lang: 'en',
    name: 'Diego A. Hernández',
    contact: [
      'Guatemala City, Guatemala',
      'diego.hernandez@example.com',
      '+502 5000-0202',
      'linkedin.com/in/dhernandez-example',
    ],
    sections: [
      {
        key: 'education',
        entries: [
          {
            org: 'Universidad del Valle de Guatemala',
            place: 'Guatemala City, Guatemala',
            role: 'B.S. in Computer Science. GPA 3.8/4.0, Dean’s List',
            dates: '2013 – 2017',
            bullets: [
              'Capstone: real-time collaborative whiteboard with CRDTs and WebSockets (best project award).',
            ],
          },
        ],
      },
      {
        key: 'experience',
        entries: [
          {
            org: 'Atlántida Commerce',
            place: 'Remote',
            role: 'Staff Fullstack Engineer',
            dates: 'Jun 2021 – Present',
            bullets: [
              'Led a team of 6 rebuilding the merchant dashboard in Next.js and React Server Components; LCP dropped from 3.9 s to 1.4 s.',
              'Designed the payments reconciliation service (Node.js, PostgreSQL, SQS) that matches 300 k transactions/day with 99.98 % accuracy.',
              'Created the company design system (React, Storybook, design tokens) adopted by 5 product teams; UI defects fell 40 %.',
              'Drove the move to trunk-based development with feature flags; lead time for changes went from 6 days to under 1 day.',
            ],
          },
          {
            org: 'Pixelmar Studio',
            place: 'Guatemala City, Guatemala',
            role: 'Software Engineer',
            dates: 'Jan 2018 – May 2021',
            bullets: [
              'Built GraphQL APIs (Apollo, Node.js) and React frontends for 12 client products in retail and healthcare.',
              'Set up CI/CD on AWS (CodeBuild, ECS) with blue-green deploys; zero-downtime releases for 30+ months.',
              'Introduced Playwright end-to-end tests covering 85 % of critical user journeys.',
            ],
          },
        ],
      },
      {
        key: 'leadership',
        entries: [
          {
            org: 'Code Mentors GT',
            place: 'Guatemala City',
            role: 'Volunteer Mentor',
            dates: '2019 – Present',
            bullets: [
              'Mentored 25 career switchers into their first developer job through weekly code reviews and mock interviews.',
            ],
          },
        ],
      },
      {
        key: 'skills',
        lines: [
          ['Languages', 'TypeScript, JavaScript, Go, SQL, HTML/CSS'],
          [
            'Frontend',
            'React, Next.js, Tailwind CSS, Storybook, Playwright, accessibility (WCAG 2.2)',
          ],
          ['Backend', 'Node.js, NestJS, GraphQL, PostgreSQL, Redis, event-driven design'],
          ['Cloud', 'AWS (ECS, Lambda, SQS, RDS), Vercel, Docker, Terraform'],
          ['Spoken', 'Spanish (native), English (C1, Cambridge CAE)'],
          ['Interests', 'Trail running, mechanical keyboards, Guatemalan coffee roasting'],
        ],
      },
    ],
  },

  candidato3: {
    lang: 'es',
    name: 'Camila Ortiz Flores',
    contact: [
      'Santa Ana, El Salvador',
      'camila.ortiz@example.com',
      '+503 7000-0303',
      'github.com/camilaortiz-example',
    ],
    sections: [
      {
        key: 'education',
        entries: [
          {
            org: 'Universidad de El Salvador',
            place: 'Santa Ana, El Salvador',
            role: 'Ingeniería de Sistemas Informáticos. CUM 8.1/10',
            dates: '2019 – 2024',
            bullets: [
              'Proyecto de graduación: sistema de citas para la clínica universitaria (Django, PostgreSQL), en uso por 2 000 estudiantes.',
            ],
          },
          {
            org: 'Bootcamp Backend con Python',
            place: 'Remoto',
            role: 'Certificado de finalización, primer lugar del proyecto final',
            dates: 'ene – jun 2025',
            bullets: [],
          },
        ],
      },
      {
        key: 'experience',
        entries: [
          {
            org: 'Datacentro Pacífico',
            place: 'Santa Ana, El Salvador',
            role: 'Desarrolladora Junior',
            dates: 'jul 2025 – actualidad',
            bullets: [
              'Desarrollo endpoints REST en Django REST Framework para el portal de clientes; 30 historias entregadas en 6 meses.',
              'Escribí tests con pytest para el módulo de facturación; la cobertura pasó de 35 % a 72 %.',
              'Documenté la API con OpenAPI y reduje a la mitad las consultas de soporte del equipo móvil.',
            ],
          },
          {
            org: 'Universidad de El Salvador',
            place: 'Santa Ana, El Salvador',
            role: 'Practicante de desarrollo (servicio social)',
            dates: 'feb – nov 2024',
            bullets: [
              'Migré hojas de cálculo de inventario a una app web en Django para la biblioteca de la facultad.',
            ],
          },
        ],
      },
      {
        key: 'projects',
        entries: [
          {
            org: 'ReservaYa: API de reservas',
            place: 'github.com/camilaortiz-example/reservaya',
            role: 'Proyecto personal',
            dates: '2025',
            bullets: [
              'API en Django con autenticación JWT, control de solapamiento de horarios y despliegue en Docker.',
            ],
          },
        ],
      },
      {
        key: 'skills',
        lines: [
          ['Lenguajes', 'Python, JavaScript, SQL'],
          ['Herramientas', 'Django, Django REST Framework, PostgreSQL, pytest, Git, Docker, Linux'],
          ['Aprendiendo', 'TypeScript, Node.js, NestJS'],
          ['Idiomas', 'Español (nativo), inglés (B1)'],
          ['Intereses', 'Voluntariado en clubes de programación para colegios, ciclismo urbano'],
        ],
      },
    ],
  },
};

const HEADINGS = {
  es: {
    education: 'Educación',
    experience: 'Experiencia',
    projects: 'Proyectos y liderazgo',
    leadership: 'Liderazgo y actividades',
    skills: 'Habilidades e intereses',
  },
  en: {
    education: 'Education',
    experience: 'Experience',
    projects: 'Projects & Leadership',
    leadership: 'Leadership & Activities',
    skills: 'Skills & Interests',
  },
};

/** Parte un texto en líneas que caben en `width` con la fuente y tamaño dados. */
function wrap(text, font, size, width) {
  // Un número no se separa de su unidad ni de sus miles al cortar ("3.9 s", "48 %", "2 000").
  const glued = text.replace(
    /(\d) (?=\d{3}\b|(%|s|ms|k|M|days?|meses|estrellas|asistentes|estudiantes|clientes)\b|%)/g,
    '$1\u00a0',
  );
  const lines = [];
  let line = '';
  for (const word of glued.split(/ +/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Renderiza un CV con el diseño Harvard y devuelve los bytes del PDF. */
export async function renderHarvardCv(cv) {
  const doc = await PDFDocument.create();
  doc.setTitle(`${cv.name} · CV`);
  doc.setAuthor(cv.name);
  doc.setCreator('HireMind AI demo seed');
  const page = doc.addPage([PAGE.width, PAGE.height]);
  const font = {
    regular: await doc.embedFont(StandardFonts.TimesRoman),
    bold: await doc.embedFont(StandardFonts.TimesRomanBold),
    italic: await doc.embedFont(StandardFonts.TimesRomanItalic),
  };
  const right = PAGE.width - MARGIN.x;
  const width = right - MARGIN.x;
  let y = PAGE.height - MARGIN.top;

  const text = (value, x, size, f = font.regular) => {
    page.drawText(value, { x, y, size, font: f, color: INK });
  };
  const centered = (value, size, f) => {
    text(value, (PAGE.width - f.widthOfTextAtSize(value, size)) / 2, size, f);
  };
  const rightAligned = (value, size, f) => {
    text(value, right - f.widthOfTextAtSize(value, size), size, f);
  };

  // Encabezado: nombre centrado y línea de contacto.
  centered(cv.name, 22, font.bold);
  y -= 17;
  centered(cv.contact.join('  ·  '), 10, font.regular);
  y -= 10;

  for (const section of cv.sections) {
    y -= 13;
    const heading = HEADINGS[cv.lang][section.key].toUpperCase();
    centered(heading, 11, font.bold);
    y -= 5;
    page.drawLine({
      start: { x: MARGIN.x, y },
      end: { x: right, y },
      thickness: 0.7,
      color: RULE,
    });
    y -= 13;

    if (section.lines) {
      for (const [label, value] of section.lines) {
        const prefix = `${label}: `;
        const prefixWidth = font.bold.widthOfTextAtSize(prefix, 10.5);
        const lines = wrap(value, font.regular, 10.5, width - prefixWidth);
        text(prefix, MARGIN.x, 10.5, font.bold);
        lines.forEach((line, i) => {
          text(line, MARGIN.x + prefixWidth, 10.5);
          if (i < lines.length - 1) y -= 12.5;
        });
        y -= 13.5;
      }
      continue;
    }

    for (const entry of section.entries) {
      text(entry.org, MARGIN.x, 11, font.bold);
      rightAligned(entry.place, 10.5, font.regular);
      y -= 13;
      text(entry.role, MARGIN.x, 10.5, font.italic);
      rightAligned(entry.dates, 10.5, font.italic);
      y -= 13;
      for (const bullet of entry.bullets) {
        const indent = 14;
        const lines = wrap(bullet, font.regular, 10.5, width - indent);
        text('•', MARGIN.x + 4, 10.5);
        lines.forEach((line) => {
          text(line, MARGIN.x + indent, 10.5);
          y -= 12.5;
        });
      }
      y -= 4;
    }
  }

  if (y < MARGIN.bottom) {
    throw new Error(`El CV de ${cv.name} no cabe en una página (y=${Math.round(y)}).`);
  }
  return doc.save();
}

// Ejecución directa: escribe los PDF en la carpeta indicada para revisarlos.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] ?? '.';
  for (const [tag, cv] of Object.entries(DEMO_CVS)) {
    const file = join(out, `${tag}.pdf`);
    await writeFile(file, await renderHarvardCv(cv));
    console.log(file);
  }
}
