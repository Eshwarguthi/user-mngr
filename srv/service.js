const cds = require('@sap/cds');
const {
    readUsers,
    readUserSystems,
    readSystemAuthorizations,
    readRoleMenuItems,
    readAuthorizationObjects,
    readAuthorizationUsers,
    readAuthorizations,
    readOnPremRoles,
    readIdPs,
    createSystemAuthorization,
    assignRole,
    assignOnPremRole,
    createUserPlaceholder,
    removeRole,
    readDestinations,
    readSystemTypes,
    readAuditActionValues,
    readAuditStatusValues,
    addDestination,
    setDestination
} = require('./lib/handlers');

module.exports = cds.service.impl(async function () {
    const {
        User,
        UserSystem,
        SystemAuthorization,
        RoleMenuItem,
        AuthorizationObject,
        AuthorizationUser,
        IdP,
        Authorization,
        OnPremRole,
        Destination,
        SystemType,
        AuditActionValue,
        AuditStatusValue
    } = this.entities;

    this.on('READ', User, readUsers);
    this.on('READ', UserSystem, readUserSystems);
    this.on('READ', SystemAuthorization, readSystemAuthorizations);
    this.on('READ', RoleMenuItem, readRoleMenuItems);
    this.on('READ', AuthorizationObject, readAuthorizationObjects);
    this.on('READ', AuthorizationUser, readAuthorizationUsers);
    this.on('READ', IdP, readIdPs);
    this.on('READ', Authorization, readAuthorizations);
    this.on('READ', OnPremRole, readOnPremRoles);
    this.on('READ', Destination, readDestinations);
    this.on('READ', SystemType, readSystemTypes);
    this.on('READ', AuditActionValue, readAuditActionValues);
    this.on('READ', AuditStatusValue, readAuditStatusValues);
    this.on('CREATE', SystemAuthorization, createSystemAuthorization);
    this.on('DELETE', SystemAuthorization, removeRole);
    this.on('assignRole', UserSystem, assignRole);
    this.on('assignOnPremRole', UserSystem, assignOnPremRole);
    this.on('createUser', createUserPlaceholder);
    this.on('removeRole', SystemAuthorization, removeRole);
    this.on('addDestination', User, addDestination);
    this.on('setDestination', User, setDestination);
});