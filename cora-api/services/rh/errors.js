/** Erro de regra do módulo de RH: vira { success:false, error, code } com o status HTTP. */
class RhError extends Error {
    constructor(code, status, message) {
        super(message || code);
        this.name = 'RhError';
        this.code = code;
        this.status = status;
    }
}
module.exports = { RhError };
