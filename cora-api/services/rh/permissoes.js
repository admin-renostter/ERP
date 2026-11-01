/**
 * Quem pode ver e mexer no RH.
 *  - staff (superadmin, admin, rh): tudo do módulo.
 *  - gestor de área: qualquer usuário que é gestor_id da vaga — só aquela vaga.
 *  - aprovar vaga: superadmin/admin sempre; rh só se não foi ele quem criou.
 *  - superadmin: acesso total (edita a vaga em qualquer situação, reativa e exclui).
 */
const STAFF = new Set(['superadmin', 'admin', 'rh']);

function isRhStaff(auditInfo) {
    return !!auditInfo && STAFF.has(auditInfo.role);
}

function isSuperAdmin(auditInfo) {
    return !!auditInfo && auditInfo.role === 'superadmin';
}

function ehGestor(auditInfo, vaga) {
    return !!(auditInfo && vaga && vaga.gestor_id && vaga.gestor_id === auditInfo.userId);
}

function podeVerVaga(auditInfo, vaga) {
    return isRhStaff(auditInfo) || ehGestor(auditInfo, vaga);
}

function podeAprovarVaga(auditInfo, vaga) {
    if (!auditInfo) return false;
    if (auditInfo.role === 'superadmin' || auditInfo.role === 'admin') return true;
    return auditInfo.role === 'rh' && !!vaga && vaga.criada_por !== auditInfo.userId;
}

module.exports = { isRhStaff, isSuperAdmin, ehGestor, podeVerVaga, podeAprovarVaga };
