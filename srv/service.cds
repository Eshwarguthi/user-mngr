using user.mngr.db as db from '../db/schema';

namespace user.mngr.srv;

type RoleSelectionID : Integer;
type DestinationName : String(100);
type OnPremRoleName : String(100);
type CreateUserTarget : String(100);

service UserMngrService @(
    path     : 'usr-mngr',
    requires : 'UserAdmin'
) {
    entity User {
        key eMail          : String;
            userName       : String;
            displayName    : String;
            externalId     : String;
            firstName      : String;
            lastName       : String;
            systemType     : String(30);
            destination    : String(100);
            systems        : Composition of many UserSystem
                                 on systems.parent_eMail = eMail;
    } actions {
        @cds.odata.bindingparameter.collection
        action setDestination(destinationName : DestinationName) returns Boolean;
        @cds.odata.bindingparameter.collection
        action addDestination(destinationName : String(100)) returns Boolean;
    };

    entity UserSystem {
        key parent_eMail       : String;
        key systemId           : String(100);
            systemType         : String(30);
            canManageBtpRoles  : Boolean;
            canManageOnPremRoles : Boolean;
            origin_originKey   : String;
            destination        : String(100);
            userName           : String;
            displayName        : String;
            externalId         : String;
            firstName          : String;
            lastName           : String;
            isActive           : Boolean;
            isVerified         : Boolean;
            parent             : Association to one User
                                     on parent.eMail = parent_eMail;
            authorizations     : Composition of many SystemAuthorization
                                     on authorizations.parent_eMail = parent_eMail
                                    and authorizations.parent_systemId = systemId;
    } actions {
        action assignRole(authorization_ID : RoleSelectionID) returns Boolean;
        action assignOnPremRole(roleName : OnPremRoleName) returns Boolean;
    };

    action createUser(target : CreateUserTarget) returns Boolean;

    entity SystemAuthorization {
        key parent_eMail            : String;
        key parent_systemId         : String(100);
        key authorization_ID        : Integer;
            authorizationName       : String;
            authorizationDescription: String;
            canRemoveRole           : Boolean;
            parent                  : Association to one UserSystem
                                          on parent.parent_eMail = parent_eMail
                                         and parent.systemId = parent_systemId;
            authorization           : Association to one Authorization
                                          on authorization.ID = authorization_ID;
            menuItems               : Composition of many RoleMenuItem
                                          on  menuItems.parent_eMail    = parent_eMail
                                          and menuItems.parent_systemId = parent_systemId
                                          and menuItems.roleName        = authorizationName;
            authObjects             : Composition of many AuthorizationObject
                                          on  authObjects.parent_eMail    = parent_eMail
                                          and authObjects.parent_systemId = parent_systemId
                                          and authObjects.roleName        = authorizationName;
            users                   : Composition of many AuthorizationUser
                                          on  users.parent_eMail    = parent_eMail
                                          and users.parent_systemId = parent_systemId
                                          and users.roleName        = authorizationName;
    } actions {
        action removeRole() returns Boolean;
    };

    @readonly
    entity IdP {
        key originKey : String;
            name      : String;
    };

    @readonly
    entity Authorization {
        key ID          : Integer;
            name        : String;
            description : String;
    };

    @readonly
    entity AuthorizationObject {
        key parent_eMail    : String;
        key parent_systemId : String(100);
        key roleName        : String(100);
        key counter         : String(30);
            object          : String(100);
            auth            : String(100);
            field           : String(100);
            lowValue        : String(255);
            highValue       : String(255);
    };

    @readonly
    entity RoleMenuItem {
        key parent_eMail    : String;
        key parent_systemId : String(100);
        key roleName        : String(100);
        key objectId        : String(30);
            type            : String(30);
            object          : String(100);
            text            : String(255);
            sortOrder       : String(20);
    };

    @readonly
    entity AuthorizationUser {
        key parent_eMail    : String;
        key parent_systemId : String(100);
        key roleName        : String(100);
        key userName        : String(100);
            fullName        : String(255);
            fromDate        : String(10);
            toDate          : String(10);
    };

    @readonly
    entity OnPremRole {
        key name        : String(100);
            systemId    : String(100);
            roleType    : String(20);
            description : String(255);
    };

    entity Destination {
        key name        : String(100);
            isSelected  : Boolean;
    };

    @readonly
    entity SystemType {
        key name : String(30);
    };

    @readonly
    entity AuditLog as projection on db.AuditLog;

    @readonly
    entity AuditActionValue {
        key name : String(30);
    };

    @readonly
    entity AuditStatusValue {
        key name : String(20);
    };
}
