namespace user.mngr.db;

using { cuid, managed } from '@sap/cds/common';

entity AuditLog : cuid, managed {
    action          : String(30);
    status          : String(20);
    actorEmail      : String(255);
    targetUserEmail : String(255);
    targetUserName  : String(120);
    roleName        : String(255);
    systemId        : String(100);
    details         : String(2000);
    correlationId   : String(100);
}
