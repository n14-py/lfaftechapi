const { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } = require('@google/generative-ai');
const { AiRun } = require('../models');
const { HttpError } = require('../errors');
const { findInvestigation, loadDossier } = require('./dossier');
const { record } = require('./audit');
const { notify } = require('./notify');
const {
    buildPackage,
    buildPrompt,
    parseModelJson,
    resultadoNoTocaExpediente,
    hashText
} = require('../domain');

let generator = null;

function geminiKeys() {
    return [
        process.env.GEMINI_API_KEY,
        process.env.GEMINI_API_KEY_2,
        process.env.GEMINI_API_KEY_3,
        process.env.GEMINI_API_KEY_4,
        process.env.GEMINI_API_KEY_5,
        process.env.GEMINI_API_KEY_6,
        process.env.GEMINI_API_KEY_7,
        process.env.GEMINI_API_KEY_8
    ].filter((key) => key && String(key).trim().length > 10);
}

function modelName() {
    return process.env.WORKING_GEMINI_MODEL || 'gemma-4-26b-a4b-it';
}

async function defaultGenerate(prompt) {
    const keys = geminiKeys();
    if (!keys.length) {
        throw new HttpError(503, 'No hay claves GEMINI_API_KEY configuradas. El análisis no se inventa.', 'GEMINI_NO_CONFIGURADO');
    }
    let last = null;
    for (const key of keys) {
        try {
            const client = new GoogleGenerativeAI(key);
            const model = client.getGenerativeModel({
                model: modelName(),
                safetySettings: [
                    { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
                    { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
                    { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
                    { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE }
                ]
            });
            const result = await model.generateContent(prompt);
            return result.response.text();
        } catch (error) {
            last = error;
        }
    }
    const message = last && last.message ? last.message.replace(/key=[^&\s]+/gi, 'key=***') : 'La IA no respondió.';
    throw new HttpError(502, message.slice(0, 300), 'GEMINI');
}

function setGeneratorForTests(fn) {
    if (process.env.NODE_ENV !== 'test') {
        throw new Error('El generador de prueba solo se reemplaza con NODE_ENV=test.');
    }
    generator = fn;
}

async function analyze(investigationKey, actor, ip) {
    const investigation = await findInvestigation(investigationKey, actor);
    const dossier = await loadDossier(investigation);
    const paquete = buildPackage(dossier);
    if (!(paquete.textoRecopilado || '').trim() && !(paquete.fuentes || []).length) {
        throw new HttpError(400, 'La investigación no tiene texto ni fuentes para analizar.', 'VACIA');
    }
    const original = investigation.textoRecopilado;
    const originalHash = hashText(original);
    const run = await AiRun.create({
        investigacionId: investigation._id,
        estado: 'procesando',
        paquete,
        modelo: modelName(),
        textoOriginalHash: originalHash,
        actor: actor.sub
    });
    try {
        const generate = generator || defaultGenerate;
        const raw = await generate(buildPrompt(paquete));
        const resultado = parseModelJson(raw);
        if (!resultado.noticiaOriginal && !resultado.resumen && !resultado.hechosConfirmados.length) {
            throw new HttpError(502, 'La IA no devolvió un análisis utilizable.', 'IA_VACIA');
        }
        run.estado = 'lista';
        run.resultado = resultado;
        run.error = '';
        await run.save();
        const patch = resultadoNoTocaExpediente();
        investigation.tieneAnalisisIa = patch.tieneAnalisisIa;
        if (investigation.textoRecopilado !== original || hashText(investigation.textoRecopilado) !== originalHash) {
            investigation.textoRecopilado = original;
            investigation.textoHash = originalHash;
        }
        await investigation.save();
        await record({ accion: 'ia', actor: actor.sub, entidad: 'investigacion', entidadId: investigation._id, detalle: investigation.codigo, ip });
        return run.toObject();
    } catch (error) {
        run.estado = 'error';
        run.error = error.message || 'Error de IA';
        await run.save();
        await notify({
            tipo: 'error_integracion',
            titulo: 'Falló el análisis de una investigación',
            detalle: `${investigation.codigo}: ${run.error}`,
            investigacionId: investigation._id
        });
        throw error;
    }
}

async function listRuns(investigationKey, actor) {
    const investigation = await findInvestigation(investigationKey, actor);
    const items = await AiRun.find({ investigacionId: investigation._id }).sort({ createdAt: -1 }).limit(20).lean();
    return { items };
}

function geminiStatus() {
    const keys = geminiKeys();
    return { configurado: keys.length > 0, cuentas: keys.length, modelo: modelName() };
}

module.exports = { analyze, listRuns, geminiStatus, setGeneratorForTests, buildPackage };
