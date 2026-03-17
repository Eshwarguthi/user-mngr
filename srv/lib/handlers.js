const cds = require('@sap/cds');
const { executeHttpRequest } = require('@sap-cloud-sdk/http-client');

const SYSTEM_TYPE_BTP = 'BTP';
const SYSTEM_TYPE_ON_PREM = 'On premise system';
const ON_PREM_TEST_SYSTEM_ID = 'S3X';
const ON_PREM_TEST_ROLE_NAME = 'Z_DEMO123';

let xsuaa = null;
let db = null;
const configuredDestinations = new Set();
const configuredBtpDestinations = new Set();
let selectedDestination = null;
const externalRoleServicePath = '/sap/opu/odata/sap/ZPTG_USER_ROLE_SRV';
const externalUserPath = `${externalRoleServicePath}/ZPTG_USER_DATA`;
const externalRolesPath = `${externalRoleServicePath}/ZPTG_USER_ROLES`;
const externalSystemRolesPath = `${externalRoleServicePath}/ZPTG_SYSTEM_ROLES`;
const externalRoleMenuPath = `${externalRoleServicePath}/ZPTG_ROLE_MENU`;
const externalRoleAuthObjectsPath = `${externalRoleServicePath}/ZPTG_ROLE_AUTH_OBJECTS`;

(async function () {
    xsuaa = await cds.connect.to('xsuaa-api');
})();

async function getDb() {
    if (!db) {
        db = await cds.connect.to('db');
    }
    return db;
}

function getActorEmail(req) {
    const candidate = req?.user?.attr?.email
        || req?.user?.attr?.mail
        || req?.user?.id
        || 'unknown';
    return String(candidate || 'unknown').trim().toLowerCase();
}

function getCorrelationId(req) {
    return String(req?.headers?.['x-correlation-id'] || req?.id || '').trim();
}

function getErrorText(err) {
    if (!err) {
        return '';
    }

    const message = err?.message || err?.response?.data?.error_description || err?.response?.data?.message;
    if (message) {
        return String(message);
    }

    try {
        return JSON.stringify(err);
    } catch (_err) {
        return String(err);
    }
}

async function writeAuditLog(req, data) {
    try {
        const database = await getDb();
        await database.run(
            INSERT.into('user.mngr.db.AuditLog').entries({
                action: data.action,
                status: data.status,
                actorEmail: data.actorEmail || getActorEmail(req),
                targetUserEmail: data.targetUserEmail || null,
                targetUserName: data.targetUserName || null,
                roleName: data.roleName || null,
                systemId: data.systemId || null,
                details: data.details || null,
                correlationId: data.correlationId || getCorrelationId(req)
            })
        );
    } catch (err) {
        // Audit persistence must never break role assignment/removal flows.
        console.error('[audit] failed to persist log:', getErrorText(err));
    }
}

async function getAllResources(resourcePath) {
    const resources = [];
    const count = 500;
    let startIndex = 1;

    while (true) {
        const separator = resourcePath.includes('?') ? '&' : '?';
        const response = await xsuaa.get(`${resourcePath}${separator}startIndex=${startIndex}&count=${count}`);
        const chunk = response.resources || [];

        resources.push(...chunk);

        const totalResults = response.totalResults ?? resources.length;
        if (chunk.length === 0 || resources.length >= totalResults) {
            break;
        }

        startIndex += chunk.length;
    }

    return resources;
}

async function getAuthorizationsAndMap() {
    const groups = await getAllResources('/Groups');

    const sortedGroups = groups
        .map(group => {
            const name = group.displayName || group.name || group.value || group.id;
            return {
                id: group.id,
                name,
                description: group.description || name
            };
        })
        .filter(group => !!group.name)
        .sort((groupA, groupB) => groupA.name.localeCompare(groupB.name));

    const auths = [];
    const authByGroupKey = {};
    const groupNameByAuthId = {};
    const groupIdentifierByAuthId = {};
    const groupIdentifierByName = {};

    sortedGroups.forEach((group, index) => {
        const id = index + 1;
        const groupIdentifier = group.id || group.name;
        auths.push({
            ID: id,
            name: group.name,
            description: group.description
        });

        if (group.id) {
            authByGroupKey[group.id] = id;
        }
        authByGroupKey[group.name] = id;
        groupNameByAuthId[id] = group.name;
        groupIdentifierByAuthId[id] = groupIdentifier;
        groupIdentifierByName[group.name] = groupIdentifier;
    });

    return { auths, authByGroupKey, groupNameByAuthId, groupIdentifierByAuthId, groupIdentifierByName };
}

async function getUsers() {
    const users = await getAllResources('/Users');

    return users.map(user => {
        const firstName = user.name?.givenName || null;
        const lastName = user.name?.familyName || null;

        return {
            userName: user.userName,
            origin_originKey: user.origin,
            btpId: user.id,
            systemType: SYSTEM_TYPE_BTP,
            externalId: user.externalId,
            firstName,
            lastName,
            displayName: `${firstName || ''} ${lastName || ''}`.trim(),
            eMail: (user.emails && user.emails.length > 0) ? user.emails[0].value : null,
            isActive: user.active,
            isVerified: user.verified,
            groups: user.groups || []
        };
    });
}

function pickFirst(source, keys) {
    for (const key of keys) {
        if (source && source[key] !== undefined && source[key] !== null && source[key] !== '') {
            return source[key];
        }
    }
    return null;
}

function getEmailLocalPart(email) {
    if (!email || typeof email !== 'string') {
        return null;
    }

    const atIndex = email.indexOf('@');
    if (atIndex <= 0) {
        return email;
    }

    return email.slice(0, atIndex);
}

function mapExternalUsers(rows, destinationName) {
    return rows
        .map(row => {
            const email = pickFirst(row, ['Email', 'EMAIL', 'Mail', 'mail', 'EMail', 'eMail']);
            const mappedUserName = pickFirst(row, [
                'Username',
                'UserName',
                'USERNAME',
                'userName',
                'BNAME',
                'bname',
                'UNAME',
                'uname',
                'Uname',
                'USER',
                'User',
                'SAPUSER',
                'SAP_USER',
                'PERNR',
                'ExternalId',
                'EXTERNALID',
                'externalId'
            ]);
            const userName = mappedUserName || getEmailLocalPart(email);

            if (!userName && !email) {
                return null;
            }

            const firstName = pickFirst(row, ['FirstName', 'FIRSTNAME', 'NameFirst', 'VORNA', 'firstName']);
            const lastName = pickFirst(row, ['LastName', 'LASTNAME', 'NameLast', 'NACHN', 'lastName']);
            const fullName = pickFirst(row, ['DisplayName', 'DISPLAYNAME', 'FullName', 'FULLNAME', 'Name', 'NAME', 'ENAME']);
            const externalId = pickFirst(row, ['ExternalId', 'EXTERNALID', 'PERNR', 'externalId']) || userName || email;
            const active = pickFirst(row, ['IsActive', 'ACTIVE', 'isActive']);
            const displayName = `${firstName || ''} ${lastName || ''}`.trim()
                || (fullName ? String(fullName).trim() : '')
                || String(userName || email || '');

            return {
                userName: String(userName || email),
                origin_originKey: String(destinationName),
                btpId: null,
                systemType: SYSTEM_TYPE_ON_PREM,
                destination: String(destinationName),
                externalId: String(externalId),
                firstName: firstName ? String(firstName) : null,
                lastName: lastName ? String(lastName) : null,
                displayName,
                eMail: email ? String(email) : null,
                isActive: active === null ? true : Boolean(active),
                isVerified: true,
                groups: []
            };
        })
        .filter(user => !!user);
}

async function getUsersFromDestination(destinationName) {
    const candidateUrls = [
        `${externalUserPath}?$format=json`,
        `${externalRoleServicePath}/ZPTG_USER_DATASet?$format=json`
    ];

    let response;
    let lastError;

    for (const url of candidateUrls) {
        try {
            response = await executeHttpRequest(
                { destinationName },
                {
                    method: 'GET',
                    url
                }
            );
            lastError = null;
            break;
        } catch (err) {
            lastError = err;
            const status = err?.status || err?.statusCode || err?.response?.status;
            // If entity-set name is different, try next candidate. For auth/connectivity errors, fail fast.
            if (status !== 404) {
                throw err;
            }
        }
    }

    if (!response && lastError) {
        throw lastError;
    }

    const payload = response?.data;
    const rows = payload?.d?.results || payload?.value || [];
    return mapExternalUsers(rows, destinationName);
}

async function getAllResourcesFromBtpDestination(destinationName, resourcePath) {
    const resources = [];
    const count = 500;
    let startIndex = 1;

    while (true) {
        const separator = resourcePath.includes('?') ? '&' : '?';
        const response = await executeHttpRequest(
            { destinationName },
            {
                method: 'GET',
                url: `${resourcePath}${separator}startIndex=${startIndex}&count=${count}`,
                headers: {
                    Accept: 'application/json'
                }
            }
        );

        const payload = response?.data;
        const chunk = payload?.resources || [];
        resources.push(...chunk);

        const totalResults = payload?.totalResults ?? resources.length;
        if (chunk.length === 0 || resources.length >= totalResults) {
            break;
        }

        startIndex += chunk.length;
    }

    return resources;
}

async function getUsersFromBtpDestination(destinationName) {
    const users = await getAllResourcesFromBtpDestination(destinationName, '/Users');

    return users.map(user => {
        const firstName = user.name?.givenName || null;
        const lastName = user.name?.familyName || null;

        return {
            userName: user.userName,
            // Use destination as logical system ID so systems table shows subaccount source clearly.
            origin_originKey: destinationName,
            btpId: user.id,
            systemType: SYSTEM_TYPE_BTP,
            // Keep destination to mark remote BTP source and prevent role-management actions there.
            destination: destinationName,
            externalId: user.externalId,
            firstName,
            lastName,
            displayName: `${firstName || ''} ${lastName || ''}`.trim(),
            eMail: (user.emails && user.emails.length > 0) ? user.emails[0].value : null,
            isActive: user.active,
            isVerified: user.verified,
            groups: user.groups || []
        };
    });
}

function mapExternalOnPremRoles(rows, destinationName) {
    const roleByName = new Map();

    (rows || []).forEach(row => {
        const roleName = pickFirst(row, ['RoleName', 'ROLENAME', 'roleName', 'AgrName', 'AGR_NAME', 'agr_name', 'agrName']);
        if (!roleName || String(roleName).trim() === '') {
            return;
        }

        const normalizedRoleName = String(roleName).trim();
        const roleType = String(
            pickFirst(row, ['RoleType', 'ROLETYPE', 'roleType']) || 'SINGLE'
        ).trim().toUpperCase();
        const roleDescription = pickFirst(row, [
            'RoleDescription',
            'ROLEDESCRIPTION',
            'roleDescription',
            'Description',
            'DESCRIPTION',
            'description',
            'Text',
            'TEXT',
            'text'
        ]);

        if (!roleByName.has(normalizedRoleName)) {
            roleByName.set(normalizedRoleName, {
                name: normalizedRoleName,
                systemId: destinationName,
                roleType,
                description: roleDescription !== undefined && roleDescription !== null && String(roleDescription).trim() !== ''
                    ? String(roleDescription).trim()
                    : normalizedRoleName
            });
        }
    });

    return Array.from(roleByName.values())
        .sort((roleA, roleB) => {
            if (roleA.roleType !== roleB.roleType) {
                return roleA.roleType.localeCompare(roleB.roleType);
            }
            return roleA.name.localeCompare(roleB.name);
        });
}

async function getOnPremRolesFromDestination(destinationName) {
    const response = await executeHttpRequest(
        { destinationName },
        {
            method: 'GET',
            url: `${externalSystemRolesPath}?$format=json`
        }
    );

    const payload = response?.data;
    const rows = payload?.d?.results || payload?.value || [];
    return mapExternalOnPremRoles(rows, destinationName);
}

function buildODataKeyLiteral(value) {
    return String(value || '').replace(/'/g, "''");
}

function createStableRoleId(roleName) {
    // Deterministic positive 31-bit hash to keep OData keys stable across refreshes.
    const input = String(roleName || '').trim();
    let hash = 0;

    for (let i = 0; i < input.length; i++) {
        hash = ((hash * 31) + input.charCodeAt(i)) | 0;
    }

    return (hash & 0x7fffffff) || 1;
}

function mapExternalRoles(rows) {
    const roleByName = new Map();

    (rows || []).forEach(row => {
        const roleName = pickFirst(row, ['RoleName', 'ROLENAME', 'roleName', 'AgrName', 'AGR_NAME', 'agr_name', 'agrName']);
        if (roleName === undefined || roleName === null || String(roleName).trim() === '') {
            return;
        }

        const normalizedRoleName = String(roleName).trim();
        const roleDescription = pickFirst(row, [
            'RoleDescription',
            'ROLEDESCRIPTION',
            'roleDescription',
            'Description',
            'DESCRIPTION',
            'description',
            'Text',
            'TEXT',
            'text'
        ]);

        if (!roleByName.has(normalizedRoleName)) {
            roleByName.set(normalizedRoleName, {
                roleName: normalizedRoleName,
                roleDescription: roleDescription !== undefined && roleDescription !== null && String(roleDescription).trim() !== ''
                    ? String(roleDescription).trim()
                    : normalizedRoleName
            });
        }
    });

    return Array.from(roleByName.values())
        .sort((roleA, roleB) => roleA.roleName.localeCompare(roleB.roleName))
        .map((role) => ({
            authorization_ID: createStableRoleId(role.roleName),
            authorizationName: role.roleName,
            authorizationDescription: role.roleDescription,
            canRemoveRole: false
        }));
}

async function getUserRolesFromDestination(destinationName, userId) {
    const keyLiteral = buildODataKeyLiteral(userId);
    const url = encodeURI(`${externalUserPath}('${keyLiteral}')/to_Roles?$format=json`);
    const response = await executeHttpRequest(
        { destinationName },
        {
            method: 'GET',
            url
        }
    );

    const payload = response?.data;
    const rows = payload?.d?.results || payload?.value || [];
    return mapExternalRoles(rows);
}

async function assignRoleInDestination(destinationName, userId, roleName) {
    const userLiteral = encodeURIComponent(buildODataKeyLiteral(userId));
    const roleLiteral = encodeURIComponent(buildODataKeyLiteral(roleName));

    const candidateUrls = [
        `${externalRoleServicePath}/AssignRole?RoleName='${roleLiteral}'&Username='${userLiteral}'`,
        `${externalRoleServicePath}/AssignRole?RoleName='${roleLiteral}'&UserName='${userLiteral}'`
    ];

    let response;
    let lastError;

    for (const url of candidateUrls) {
        try {
            response = await executeHttpRequest(
                { destinationName },
                {
                    method: 'POST',
                    url,
                    headers: {
                        Accept: 'application/json'
                    }
                },
                {
                    fetchCsrfToken: true
                }
            );
            lastError = null;
            break;
        } catch (err) {
            lastError = err;
            const status = err?.status || err?.statusCode || err?.response?.status;
            if (status !== 404) {
                throw err;
            }
        }
    }

    if (!response && lastError) {
        throw lastError;
    }

    const payload = response?.data;
    const props = payload?.d || payload || {};
    const successValue = props.Success ?? props.Sucess ?? props.success ?? props.sucess;
    const alreadyAssignedValue = props.AlreadyAssigned ?? props.alreadyAssigned ?? false;
    const message = String(props.Message || props.message || '').trim();
    const errorCode = Number(props.ErrorCode ?? props.errorCode ?? 0);

    if (successValue === false && !alreadyAssignedValue) {
        const error = new Error(message || 'On-prem role assignment failed.');
        error.code = errorCode || 400;
        throw error;
    }

    return true;
}

async function removeRoleInDestination(destinationName, userId, roleName) {
    const userLiteral = encodeURIComponent(buildODataKeyLiteral(userId));
    const roleLiteral = encodeURIComponent(buildODataKeyLiteral(roleName));
    const candidateUrls = [
        `${externalRoleServicePath}/RemoveRole?UserName='${userLiteral}'&RoleName='${roleLiteral}'`,
        `${externalRoleServicePath}/RemoveRole?Username='${userLiteral}'&RoleName='${roleLiteral}'`
    ];

    let response;
    let lastError;

    for (const url of candidateUrls) {
        try {
            response = await executeHttpRequest(
                { destinationName },
                {
                    method: 'POST',
                    url,
                    headers: {
                        Accept: 'application/json'
                    }
                },
                {
                    fetchCsrfToken: true
                }
            );
            lastError = null;
            break;
        } catch (err) {
            lastError = err;
            const status = err?.status || err?.statusCode || err?.response?.status;
            if (status !== 404) {
                throw err;
            }
        }
    }

    if (!response && lastError) {
        throw lastError;
    }

    const payload = response?.data;
    const props = payload?.d || payload || {};
    const successValue = props.Success ?? props.success ?? false;
    const alreadyRemovedValue = props.AlreadyRemoved ?? props.alreadyRemoved ?? false;
    const message = String(props.Message || props.message || '').trim();
    const errorCode = Number(props.ErrorCode ?? props.errorCode ?? 0);

    if (successValue === false && !alreadyRemovedValue) {
        const error = new Error(message || 'On-prem role removal failed.');
        error.code = errorCode || 400;
        throw error;
    }

    // Verify state after function import call to avoid silent no-op removals.
    const remainingRoles = await getUserRolesFromDestination(destinationName, userId);
    const stillAssigned = remainingRoles.some(role =>
        String(role.authorizationName || '').trim() === String(roleName || '').trim()
    );

    if (stillAssigned) {
        const error = new Error(`Role "${roleName}" is still assigned after remove call.`);
        error.code = 409;
        throw error;
    }

    return true;
}

async function getIdPs() {
    const identityProviders = await xsuaa.get('/sap/rest/identity-providers');
    return identityProviders.map(idp => ({
        originKey: idp.originKey,
        name: idp.name
    }));
}

function getWhereEqMap(req) {
    const map = {};
    const where = req.query?.SELECT?.where;

    if (!Array.isArray(where)) {
        return map;
    }

    for (let index = 0; index < where.length - 2; index++) {
        const left = where[index];
        const op = where[index + 1];
        const right = where[index + 2];

        if (left?.ref && op === '=' && right && Object.prototype.hasOwnProperty.call(right, 'val')) {
            const field = left.ref[left.ref.length - 1];
            map[field] = right.val;
            index += 2;
        }
    }

    return map;
}

function collectParamObjects(input, collector = []) {
    if (!input) {
        return collector;
    }

    if (Array.isArray(input)) {
        input.forEach(item => collectParamObjects(item, collector));
        return collector;
    }

    if (typeof input !== 'object') {
        return collector;
    }

    collector.push(input);
    Object.values(input).forEach(value => {
        if (value && typeof value === 'object') {
            collectParamObjects(value, collector);
        }
    });

    return collector;
}

function getMergedRequestContext(req) {
    const whereEq = getWhereEqMap(req);
    const requestData = req.data || {};
    const paramObjects = collectParamObjects(req.params || []);

    const merged = { ...whereEq, ...requestData };
    for (const paramObject of paramObjects) {
        Object.entries(paramObject).forEach(([key, value]) => {
            if (merged[key] === undefined || merged[key] === null || merged[key] === '') {
                merged[key] = value;
            }
        });
    }

    return merged;
}

function isCountOnlyQuery(req) {
    const columns = req.query?.SELECT?.columns;
    if (!Array.isArray(columns) || columns.length !== 1) {
        return false;
    }

    const firstColumn = columns[0];
    return firstColumn?.func === 'count';
}

function getSearchTerms(req) {
    const search = req?.query?.SELECT?.search;
    if (!search) {
        return [];
    }

    if (typeof search === 'string') {
        return [search.trim()].filter(Boolean);
    }

    if (Array.isArray(search)) {
        return search
            .map(token => {
                if (typeof token === 'string') {
                    return token;
                }
                if (token && typeof token === 'object' && Object.prototype.hasOwnProperty.call(token, 'val')) {
                    return token.val;
                }
                return '';
            })
            .map(value => String(value || '').trim())
            .filter(Boolean);
    }

    if (typeof search === 'object' && Object.prototype.hasOwnProperty.call(search, 'val')) {
        return [String(search.val || '').trim()].filter(Boolean);
    }

    return [];
}

function applyRequestFilters(rows, req) {
    const requestData = req.data || {};
    const whereEq = getWhereEqMap(req);
    const mergedFilters = { ...whereEq, ...requestData };

    let filteredRows = rows;

    Object.entries(mergedFilters).forEach(([field, value]) => {
        if (value === undefined || value === null || value === '' || field === 'IsActiveEntity') {
            return;
        }

        if (typeof value === 'object') {
            return;
        }

        const hasFieldInRows = filteredRows.some(row => Object.prototype.hasOwnProperty.call(row, field));
        if (!hasFieldInRows) {
            return;
        }

        filteredRows = filteredRows.filter(row => row[field] === value);
    });

    const searchTerms = getSearchTerms(req).map(term => term.toLowerCase());
    if (searchTerms.length > 0) {
        filteredRows = filteredRows.filter(row => {
            const searchableText = Object.values(row || {})
                .filter(value => value !== null && value !== undefined)
                .map(value => String(value).toLowerCase())
                .join(' ');

            return searchTerms.every(term => searchableText.includes(term));
        });
    }

    const totalCount = filteredRows.length;
    if (isCountOnlyQuery(req)) {
        const countAlias = req.query?.SELECT?.columns?.[0]?.as || 'counted';
        return [{ [countAlias]: totalCount }];
    }

    const limit = req.query?.SELECT?.limit;
    const rowsLimit = limit?.rows?.val;
    const offset = limit?.offset?.val || 0;

    if (rowsLimit !== undefined) {
        filteredRows = filteredRows.slice(offset, offset + rowsLimit);
    }

    if (req.query?.SELECT?.count === true) {
        filteredRows.$count = totalCount;
    }

    return filteredRows;
}

function collectRoleContexts(input, collector = []) {
    if (!input) {
        return collector;
    }

    if (Array.isArray(input)) {
        input.forEach(item => collectRoleContexts(item, collector));
        return collector;
    }

    if (typeof input !== 'object') {
        return collector;
    }

    const hasRoleContext = Object.prototype.hasOwnProperty.call(input, 'parent_userName')
        || Object.prototype.hasOwnProperty.call(input, 'parent_origin_originKey')
        || Object.prototype.hasOwnProperty.call(input, 'authorization_ID')
        || Object.prototype.hasOwnProperty.call(input, 'authorizationName');

    if (hasRoleContext) {
        collector.push(input);
    }

    Object.values(input).forEach(value => {
        if (value && typeof value === 'object') {
            collectRoleContexts(value, collector);
        }
    });

    return collector;
}

function isNotFoundError(err) {
    const status = err?.status || err?.statusCode || err?.response?.status || err?.response?.statusCode;
    const code = err?.code;
    const message = asErrorText(err?.message);

    if (status === 404 || String(status) === '404') {
        return true;
    }

    if (code === 404 || String(code) === '404' || String(code).toUpperCase() === 'NOT_FOUND') {
        return true;
    }

    return message.includes('404') || message.includes('not found');
}

function asErrorText(value) {
    if (typeof value === 'string') {
        return value.toLowerCase();
    }

    if (value && typeof value === 'object') {
        const nested = value.message ?? value.error_description ?? value.value;
        if (typeof nested === 'string') {
            return nested.toLowerCase();
        }
        try {
            return JSON.stringify(value).toLowerCase();
        } catch (_err) {
            return String(value).toLowerCase();
        }
    }

    return String(value || '').toLowerCase();
}

function isBenignRemoveError(err) {
    const status = err?.status || err?.statusCode || err?.response?.status || err?.response?.statusCode;
    const message = asErrorText(err?.message);
    const detail = asErrorText(err?.response?.data?.error_description
        || err?.response?.data?.message
        || err?.response?.data?.error?.message
        || err?.response?.data?.error);
    const combined = `${message} ${detail}`;

    if (isNotFoundError(err)) {
        return true;
    }

    if (status === 400 || String(status) === '400') {
        return combined.includes('already removed')
            || combined.includes('already deleted')
            || combined.includes('not assigned')
            || combined.includes('is not assigned')
            || combined.includes('member')
            || (combined.includes('role') && combined.includes('not found'));
    }

    return false;
}

function isAlreadyAssignedError(err) {
    const status = err?.status || err?.statusCode || err?.response?.status || err?.response?.statusCode;
    const message = asErrorText(err?.message);
    const detail = asErrorText(err?.response?.data?.error_description
        || err?.response?.data?.message
        || err?.response?.data?.error?.message
        || err?.response?.data?.error);

    if (status === 409 || String(status) === '409') {
        return true;
    }

    return message.includes('already')
        || message.includes('exists')
        || detail.includes('already')
        || detail.includes('exists')
        || detail.includes('member');
}

function normalizeGroupName(group) {
    return group.display || group.displayName || group.value;
}

async function findBtpUser(userName, origin) {
    const users = await getAllResources('/Users');
    return users.find(user => user.userName === userName && user.origin === origin) || null;
}

function createMemberPayload(origin, btpId) {
    return {
        origin,
        type: 'USER',
        value: btpId
    };
}

async function addUserToGroup(groupIdentifier, memberPayload) {
    try {
        await xsuaa.post('/Groups/' + encodeURIComponent(groupIdentifier) + '/members', memberPayload);
    } catch (err) {
        if (isAlreadyAssignedError(err)) {
            return;
        }
        throw err;
    }
}

async function removeUserFromGroup(groupIdentifier, btpId) {
    try {
        await xsuaa.delete('/Groups/' + encodeURIComponent(groupIdentifier) + '/members/' + btpId);
    } catch (err) {
        if (isBenignRemoveError(err)) {
            return;
        }
        throw err;
    }
}

function buildScimUserPayload(data) {
    return {
        userName: data.userName,
        externalId: data.externalId,
        name: {
            familyName: data.lastName,
            givenName: data.firstName
        },
        emails: data.eMail ? [{ value: data.eMail, primary: true }] : [],
        active: data.isActive,
        verified: data.isVerified,
        origin: data.origin_originKey
    };
}

async function syncUserGroups(btpUser, targetAuthIds) {
    const authData = await getAuthorizationsAndMap();

    const requestedGroupNames = (targetAuthIds || [])
        .map(authId => authData.groupNameByAuthId[authId])
        .filter(groupName => !!groupName);

    const currentGroupNames = (btpUser.groups || [])
        .map(group => normalizeGroupName(group))
        .filter(groupName => !!groupName);

    const memberPayload = createMemberPayload(btpUser.origin, btpUser.id);

    const toAdd = requestedGroupNames.filter(groupName => !currentGroupNames.includes(groupName));
    const toRemove = currentGroupNames.filter(groupName => !requestedGroupNames.includes(groupName));

    for (const groupName of toAdd) {
        const groupIdentifier = authData.groupIdentifierByName[groupName] || groupName;
        await addUserToGroup(groupIdentifier, memberPayload);
    }

    for (const groupName of toRemove) {
        const groupIdentifier = authData.groupIdentifierByName[groupName] || groupName;
        await removeUserFromGroup(groupIdentifier, btpUser.id);
    }
}

function deduplicateUsers(users) {
    const uniqueByKey = new Map();

    users.forEach(user => {
        const userName = String(user.userName || '').trim();
        const origin = String(user.origin_originKey || '').trim();
        if (!userName || !origin) {
            return;
        }
        const key = `${userName}::${origin}`;
        if (!uniqueByKey.has(key)) {
            uniqueByKey.set(key, user);
        }
    });

    return Array.from(uniqueByKey.values());
}

async function getCombinedUsers(req) {
    const users = [];
    const btpUsers = await getUsers();
    users.push(...btpUsers);

    const btpDestinationNames = Array.from(configuredBtpDestinations);
    if (btpDestinationNames.length > 0) {
        const btpResults = await Promise.allSettled(
            btpDestinationNames.map(destinationName => getUsersFromBtpDestination(destinationName))
        );

        btpResults.forEach((result, index) => {
            if (result.status === 'fulfilled') {
                users.push(...result.value);
                return;
            }

            const destinationName = btpDestinationNames[index];
            if (req?.warn) {
                req.warn(502, `Could not fetch users from BTP destination "${destinationName}". Showing users from other sources.`);
            }
        });
    }

    const destinationNames = Array.from(configuredDestinations);
    if (destinationNames.length === 0) {
        return deduplicateUsers(users);
    }

    const destinationResults = await Promise.allSettled(
        destinationNames.map(destinationName => getUsersFromDestination(destinationName))
    );

    destinationResults.forEach((result, index) => {
        if (result.status === 'fulfilled') {
            users.push(...result.value);
            return;
        }

        const destinationName = destinationNames[index];
        const isAlsoBtpDestination = configuredBtpDestinations.has(destinationName);
        if (req?.warn && !isAlsoBtpDestination) {
            const reason = getErrorText(result.reason);
            req.warn(502, `Could not fetch users from destination "${destinationName}". ${reason || 'Showing users from other sources.'}`);
        }
    });

    return deduplicateUsers(users);
}

function applyCountAndPagination(rows, req) {
    const totalCount = rows.length;

    if (isCountOnlyQuery(req)) {
        const countAlias = req.query?.SELECT?.columns?.[0]?.as || 'counted';
        return [{ [countAlias]: totalCount }];
    }

    let pagedRows = rows;
    const limit = req.query?.SELECT?.limit;
    const rowsLimit = limit?.rows?.val;
    const offset = limit?.offset?.val || 0;

    if (rowsLimit !== undefined) {
        pagedRows = pagedRows.slice(offset, offset + rowsLimit);
    }

    if (req.query?.SELECT?.count === true) {
        pagedRows.$count = totalCount;
    }

    return pagedRows;
}

function selectPrimarySystem(systems) {
    const btpPreferred = systems.find(system => system.systemType === SYSTEM_TYPE_BTP && !system.destination)
        || systems.find(system => system.systemType === SYSTEM_TYPE_BTP && system.origin_originKey === 'sap.custom')
        || systems.find(system => system.systemType === SYSTEM_TYPE_BTP)
        || systems[0];
    return btpPreferred || null;
}

async function buildUserSystemAggregate(req) {
    const rows = await getCombinedUsers(req);
    const groupsByEmail = new Map();

    rows.forEach(row => {
        const email = String(row.eMail || '').trim().toLowerCase();
        if (!email) {
            return;
        }

        if (!groupsByEmail.has(email)) {
            groupsByEmail.set(email, []);
        }

        groupsByEmail.get(email).push(row);
    });

    const users = [];
    const systems = [];

    groupsByEmail.forEach((emailRows, email) => {
        const systemMap = new Map();

        emailRows.forEach(row => {
            const systemId = String(row.origin_originKey || row.destination || '').trim();
            if (!systemId) {
                return;
            }

            if (!systemMap.has(systemId)) {
                const systemType = row.systemType || (row.destination ? SYSTEM_TYPE_ON_PREM : SYSTEM_TYPE_BTP);
                const isRemoteBtp = systemType === SYSTEM_TYPE_BTP && !!row.destination;
                systemMap.set(systemId, {
                    parent_eMail: email,
                    systemId,
                    systemType,
                    canManageBtpRoles: systemType === SYSTEM_TYPE_BTP && !isRemoteBtp,
                    canManageOnPremRoles: systemType !== SYSTEM_TYPE_BTP,
                    origin_originKey: row.origin_originKey,
                    destination: row.destination || null,
                    userName: row.userName,
                    displayName: row.displayName,
                    externalId: row.externalId,
                    firstName: row.firstName,
                    lastName: row.lastName,
                    isActive: row.isActive,
                    isVerified: row.isVerified
                });
            }
        });

        const userSystems = Array.from(systemMap.values());
        const primary = selectPrimarySystem(userSystems);
        if (!primary) {
            return;
        }

        users.push({
            eMail: email,
            userName: primary.userName,
            displayName: primary.displayName,
            externalId: primary.externalId,
            firstName: primary.firstName,
            lastName: primary.lastName,
            systemType: primary.systemType,
            destination: primary.destination,
            _systems: userSystems
        });

        systems.push(...userSystems);
    });

    return { users, systems };
}

async function readUsers(req) {
    try {
        const { users } = await buildUserSystemAggregate(req);
        const whereEq = getWhereEqMap(req);
        const requestData = req.data || {};
        const mergedFilters = { ...whereEq, ...requestData };
        const systemTypeFilter = mergedFilters.systemType;
        const destinationFilter = mergedFilters.destination;
        delete mergedFilters.systemType;
        delete mergedFilters.destination;

        let filtered = users;

        if (systemTypeFilter) {
            filtered = filtered.filter(user => user._systems.some(system => system.systemType === systemTypeFilter));
        }

        if (destinationFilter) {
            filtered = filtered.filter(user => user._systems.some(system => (system.destination || system.origin_originKey) === destinationFilter));
        }

        Object.entries(mergedFilters).forEach(([field, value]) => {
            if (value === undefined || value === null || field === 'IsActiveEntity') {
                return;
            }
            filtered = filtered.filter(row => row[field] === value);
        });

        const rows = filtered.map(({ _systems, ...row }) => row);
        return applyCountAndPagination(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readUserSystems(req) {
    try {
        const { systems } = await buildUserSystemAggregate(req);
        return applyRequestFilters(systems, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readAuthorizations(req) {
    try {
        const { auths } = await getAuthorizationsAndMap();
        return applyRequestFilters(auths, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readOnPremRoles(req) {
    try {
        const whereEq = getWhereEqMap(req);
        const requestData = req.data || {};
        const requestedSystemId = String(whereEq.systemId || requestData.systemId || '').trim();

        const destinationSet = new Set();
        if (requestedSystemId) {
            destinationSet.add(requestedSystemId);
        }
        Array.from(configuredDestinations).forEach(destinationName => {
            destinationSet.add(destinationName);
        });

        const destinationNames = Array.from(destinationSet);
        if (destinationNames.length === 0) {
            return applyRequestFilters([], req);
        }

        const destinationResults = await Promise.allSettled(
            destinationNames.map(destinationName => getOnPremRolesFromDestination(destinationName))
        );

        const roleByName = new Map();

        destinationResults.forEach((result, index) => {
            const destinationName = destinationNames[index];

            if (result.status !== 'fulfilled') {
                if (req?.warn) {
                    req.warn(502, `Could not fetch role catalog from destination "${destinationName}".`);
                }
                return;
            }

            result.value.forEach(role => {
                if (!roleByName.has(role.name)) {
                    roleByName.set(role.name, role);
                }
            });
        });

        const rows = Array.from(roleByName.values())
            .sort((roleA, roleB) => roleA.name.localeCompare(roleB.name));

        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readSystemAuthorizations(req) {
    try {
        const whereEq = getWhereEqMap(req);
        const requestData = req.data || {};
        const mergedFilters = { ...whereEq, ...requestData };
        const parentEmail = mergedFilters.parent_eMail || req.params?.[0]?.parent_eMail;
        const parentSystemId = mergedFilters.parent_systemId || req.params?.[0]?.systemId;

        if (!parentEmail || !parentSystemId) {
            return applyCountAndPagination([], req);
        }

        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(system => system.parent_eMail === String(parentEmail).toLowerCase()
            && system.systemId === parentSystemId);

        if (!parentSystem) {
            return applyCountAndPagination([], req);
        }

        if (parentSystem.systemType !== SYSTEM_TYPE_BTP) {
            const onPremUserId = String(parentSystem.userName || '').trim();
            const destinationName = String(parentSystem.destination || parentSystem.systemId || '').trim();

            if (!onPremUserId || !destinationName) {
                return applyCountAndPagination([], req);
            }

            try {
                const onPremRoles = await getUserRolesFromDestination(destinationName, onPremUserId);
                const rows = onPremRoles.map(role => ({
                    parent_eMail: parentSystem.parent_eMail,
                    parent_systemId: parentSystem.systemId,
                    authorization_ID: role.authorization_ID,
                    authorizationName: role.authorizationName,
                    authorizationDescription: role.authorizationDescription,
                    canRemoveRole: true
                }));
                return applyRequestFilters(rows, req);
            } catch (err) {
                if (req?.warn) {
                    req.warn(502, `Could not fetch roles from destination "${destinationName}" for user "${onPremUserId}".`);
                }
                return applyCountAndPagination([], req);
            }
        }

        const btpUser = await findBtpUser(parentSystem.userName, parentSystem.origin_originKey);
        if (!btpUser) {
            return applyCountAndPagination([], req);
        }

        const authData = await getAuthorizationsAndMap();
        const authById = {};
        authData.auths.forEach(auth => {
            authById[auth.ID] = auth;
        });

        const rows = [];
        (btpUser.groups || []).forEach(group => {
            const authId = authData.authByGroupKey[group.value]
                || authData.authByGroupKey[group.display]
                || authData.authByGroupKey[group.displayName];
            if (!authId) {
                return;
            }

            const auth = authById[authId];
            rows.push({
                parent_eMail: parentSystem.parent_eMail,
                parent_systemId: parentSystem.systemId,
                authorization_ID: authId,
                authorizationName: auth?.name || null,
                authorizationDescription: auth?.description || null,
                canRemoveRole: true
            });
        });

        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readIdPs(req) {
    try {
        const btpIdps = await getIdPs();
        const destinationIdps = Array.from(new Set([
            ...Array.from(configuredDestinations),
            ...Array.from(configuredBtpDestinations)
        ])).map(destinationName => ({
            originKey: destinationName,
            name: destinationName
        }));

        const combinedIdps = [...btpIdps, ...destinationIdps];
        const uniqueByOrigin = new Map();
        combinedIdps.forEach(idp => {
            const originKey = String(idp.originKey || '').trim();
            if (originKey && !uniqueByOrigin.has(originKey)) {
                uniqueByOrigin.set(originKey, idp);
            }
        });

        return applyRequestFilters(Array.from(uniqueByOrigin.values()), req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function createUserPlaceholder(req) {
    if (req?.info) {
        const target = String(req?.data?.target || '').trim();
        if (target) {
            req.info(`Create User placeholder invoked for target "${target}".`);
        } else {
            req.info('Create User placeholder invoked.');
        }
    }
    return true;
}

async function createUser(req) {
    try {
        const data = req.data;

        const existingUser = await findBtpUser(data.userName, data.origin_originKey);
        if (existingUser) {
            req.error(400, `User \"${data.userName}\" already exists in origin \"${data.origin_originKey}\".`);
            return;
        }

        const payload = buildScimUserPayload(data);
        const created = await xsuaa.post('/Users', payload);

        const authIds = (data.authorizations || []).map(item => item.authorization_ID);
        if (authIds.length > 0) {
            await syncUserGroups({ ...created, origin: data.origin_originKey, groups: [] }, authIds);
        }

        return {
            userName: data.userName,
            origin_originKey: data.origin_originKey,
            btpId: created.id,
            externalId: data.externalId,
            firstName: data.firstName,
            lastName: data.lastName,
            displayName: `${data.firstName || ''} ${data.lastName || ''}`.trim(),
            eMail: data.eMail,
            isActive: data.isActive,
            isVerified: data.isVerified
        };
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function updateUser(req) {
    try {
        const keyUserName = req.data.userName;
        const keyOrigin = req.data.origin_originKey;
        const btpUser = await findBtpUser(keyUserName, keyOrigin);

        if (!btpUser) {
            req.error(404, `User \"${keyUserName}\" was not found in origin \"${keyOrigin}\".`);
            return;
        }

        const updatePayload = {};

        if (Object.prototype.hasOwnProperty.call(req.data, 'externalId')) {
            updatePayload.externalId = req.data.externalId;
        }

        if (Object.prototype.hasOwnProperty.call(req.data, 'firstName') || Object.prototype.hasOwnProperty.call(req.data, 'lastName')) {
            updatePayload.name = {
                familyName: Object.prototype.hasOwnProperty.call(req.data, 'lastName') ? req.data.lastName : btpUser.name?.familyName,
                givenName: Object.prototype.hasOwnProperty.call(req.data, 'firstName') ? req.data.firstName : btpUser.name?.givenName
            };
        }

        if (Object.prototype.hasOwnProperty.call(req.data, 'eMail')) {
            updatePayload.emails = req.data.eMail ? [{ value: req.data.eMail, primary: true }] : [];
        }

        if (Object.prototype.hasOwnProperty.call(req.data, 'isActive')) {
            updatePayload.active = req.data.isActive;
        }

        if (Object.prototype.hasOwnProperty.call(req.data, 'isVerified')) {
            updatePayload.verified = req.data.isVerified;
        }

        if (Object.keys(updatePayload).length > 0) {
            await xsuaa.send('PATCH', '/Users/' + btpUser.id, updatePayload, { 'If-Match': '*' });
        }

        if (Array.isArray(req.data.authorizations)) {
            const targetAuthIds = req.data.authorizations.map(item => item.authorization_ID);
            const refreshedUser = await findBtpUser(keyUserName, keyOrigin);
            await syncUserGroups(refreshedUser, targetAuthIds);
        }

        return req.data;
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function deleteUser(req) {
    try {
        const keyUserName = req.data.userName;
        const keyOrigin = req.data.origin_originKey;
        const btpUser = await findBtpUser(keyUserName, keyOrigin);

        if (!btpUser) {
            return;
        }

        await xsuaa.delete('/Users/' + btpUser.id);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function createUserAuthorization(req) {
    try {
        const data = req.data;
        const btpUser = await findBtpUser(data.parent_userName, data.parent_origin_originKey);

        if (!btpUser) {
            req.error(404, `User \"${data.parent_userName}\" was not found in origin \"${data.parent_origin_originKey}\".`);
            return;
        }

        const authData = await getAuthorizationsAndMap();
        const groupIdentifier = authData.groupIdentifierByAuthId[data.authorization_ID]
            || authData.groupNameByAuthId[data.authorization_ID];

        if (!groupIdentifier) {
            req.error(400, `Authorization ID \"${data.authorization_ID}\" is invalid.`);
            return;
        }

        const memberPayload = createMemberPayload(data.parent_origin_originKey, btpUser.id);
        await addUserToGroup(groupIdentifier, memberPayload);

        const auth = authData.auths.find(item => item.ID === data.authorization_ID);
        return {
            parent_userName: data.parent_userName,
            parent_origin_originKey: data.parent_origin_originKey,
            authorization_ID: data.authorization_ID,
            authorizationName: auth?.name || null,
            authorizationDescription: auth?.description || null
        };
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function deleteUserAuthorization(req) {
    try {
        const data = req.data;
        const btpUser = await findBtpUser(data.parent_userName, data.parent_origin_originKey);

        if (!btpUser) {
            return;
        }

        const authData = await getAuthorizationsAndMap();
        const groupIdentifier = authData.groupIdentifierByAuthId[data.authorization_ID]
            || authData.groupNameByAuthId[data.authorization_ID];

        if (!groupIdentifier) {
            return;
        }

        await removeUserFromGroup(groupIdentifier, btpUser.id);
    } catch (err) {
        if (isBenignRemoveError(err)) {
            return;
        }
        req.error(err.code || 500, err.message);
    }
}

async function assignRole(req) {
    const audit = {
        action: 'ASSIGN_ROLE',
        status: 'FAILED',
        actorEmail: getActorEmail(req),
        targetUserEmail: null,
        targetUserName: null,
        roleName: null,
        systemId: null,
        details: null,
        correlationId: getCorrelationId(req)
    };

    try {
        const binding = req.params?.[0] || {};
        const requestData = req.data || {};
        const boundContext = requestData._it && typeof requestData._it === 'object' ? requestData._it : {};
        const contextCandidates = [binding, boundContext, requestData];

        const getContextValue = keys => {
            for (const key of keys) {
                for (const candidate of contextCandidates) {
                    const value = candidate?.[key];
                    if (value !== undefined && value !== null && value !== '') {
                        return value;
                    }
                }
            }
            return null;
        };

        let userName = getContextValue(['userName', 'parent_userName']);
        let origin = getContextValue(['origin_originKey', 'origin', 'parent_origin_originKey']);
        let systemType = getContextValue(['systemType']);
        const parentEmail = String(getContextValue(['parent_eMail', 'eMail', 'email']) || '').trim().toLowerCase();
        const systemId = String(getContextValue(['systemId', 'parent_systemId']) || '').trim();
        const authorizationId = req.data.authorization_ID;

        audit.targetUserEmail = parentEmail || null;
        audit.systemId = systemId || null;

        if (!origin && systemId) {
            origin = systemId;
        }

        if ((!userName || !origin || !systemType) && parentEmail) {
            const btpUsers = await getUsers();
            const matchedByEmail = btpUsers.filter(user =>
                String(user.eMail || '').trim().toLowerCase() === parentEmail
            );

            const matchedBySystem = systemId
                ? matchedByEmail.filter(user => String(user.origin_originKey || '').trim() === systemId)
                : matchedByEmail;

            const resolved = matchedBySystem[0] || matchedByEmail[0];
            if (resolved) {
                userName = userName || resolved.userName;
                origin = origin || resolved.origin_originKey;
                systemType = systemType || resolved.systemType;
            }
        }

        if ((!userName || !origin || !systemType) && (parentEmail || systemId)) {
            const { systems } = await buildUserSystemAggregate(req);
            const selectedSystem = systems.find(system => {
                const sameEmail = !parentEmail || system.parent_eMail === parentEmail;
                const sameSystem = !systemId || String(system.systemId || '').trim() === systemId;
                return sameEmail && sameSystem;
            });

            if (selectedSystem) {
                userName = userName || selectedSystem.userName;
                origin = origin || selectedSystem.origin_originKey;
                systemType = systemType || selectedSystem.systemType;
            }
        }

        if (systemType && systemType !== SYSTEM_TYPE_BTP) {
            return true;
        }

        if (!userName || !origin) {
            audit.details = 'Could not resolve target BTP user/system context for role assignment.';
            await writeAuditLog(req, audit);
            req.error(400, 'Could not resolve target BTP user/system context for role assignment.');
            return false;
        }

        audit.targetUserName = userName || null;
        const btpUser = await findBtpUser(userName, origin);
        if (!btpUser) {
            audit.details = `User "${userName}" was not found in origin "${origin}".`;
            await writeAuditLog(req, audit);
            req.error(404, `User \"${userName}\" was not found in origin \"${origin}\".`);
            return false;
        }

        const authData = await getAuthorizationsAndMap();
        const groupIdentifier = authData.groupIdentifierByAuthId[authorizationId]
            || authData.groupNameByAuthId[authorizationId];
        audit.roleName = authData.groupNameByAuthId[authorizationId] || groupIdentifier || null;

        if (!groupIdentifier) {
            audit.details = `Authorization ID "${authorizationId}" is invalid.`;
            await writeAuditLog(req, audit);
            req.error(400, `Authorization ID \"${authorizationId}\" is invalid.`);
            return false;
        }

        const memberPayload = createMemberPayload(origin, btpUser.id);
        await addUserToGroup(groupIdentifier, memberPayload);

        audit.status = 'SUCCESS';
        audit.details = null;
        await writeAuditLog(req, audit);
        return true;
    } catch (err) {
        audit.details = getErrorText(err);
        await writeAuditLog(req, audit);
        req.error(err.code || 500, err.message);
        return false;
    }
}

async function createSystemAuthorization(req) {
    try {
        const parentEmail = req.data?.parent_eMail || req.params?.[0]?.parent_eMail;
        const parentSystemId = req.data?.parent_systemId || req.params?.[0]?.parent_systemId;
        const authorizationId = req.data?.authorization_ID;

        if (!parentEmail || !parentSystemId || authorizationId === undefined || authorizationId === null) {
            req.error(400, 'System and authorization are required.');
            return;
        }

        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(system => system.parent_eMail === String(parentEmail).toLowerCase()
            && system.systemId === parentSystemId);

        if (!parentSystem) {
            req.error(404, 'Selected system not found.');
            return;
        }

        if (parentSystem.systemType !== SYSTEM_TYPE_BTP) {
            return {
                parent_eMail: parentSystem.parent_eMail,
                parent_systemId: parentSystem.systemId,
                authorization_ID: authorizationId,
                authorizationName: null,
                authorizationDescription: null,
                canRemoveRole: true
            };
        }

        const btpUser = await findBtpUser(parentSystem.userName, parentSystem.origin_originKey);
        if (!btpUser) {
            req.error(404, 'BTP user not found for selected system.');
            return;
        }

        const authData = await getAuthorizationsAndMap();
        const groupIdentifier = authData.groupIdentifierByAuthId[authorizationId]
            || authData.groupNameByAuthId[authorizationId];

        if (!groupIdentifier) {
            req.error(400, `Authorization ID "${authorizationId}" is invalid.`);
            return;
        }

        const memberPayload = createMemberPayload(parentSystem.origin_originKey, btpUser.id);
        await addUserToGroup(groupIdentifier, memberPayload);

        const auth = authData.auths.find(item => item.ID === authorizationId);
        return {
            parent_eMail: parentSystem.parent_eMail,
            parent_systemId: parentSystem.systemId,
            authorization_ID: authorizationId,
            authorizationName: auth?.name || null,
            authorizationDescription: auth?.description || null,
            canRemoveRole: true
        };
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function assignOnPremRole(req) {
    const audit = {
        action: 'ASSIGN_ROLE',
        status: 'FAILED',
        actorEmail: getActorEmail(req),
        targetUserEmail: null,
        targetUserName: null,
        roleName: null,
        systemId: null,
        details: null,
        correlationId: getCorrelationId(req)
    };

    try {
        const binding = req.params?.[0] || {};
        const requestData = req.data || {};
        const boundContext = requestData._it && typeof requestData._it === 'object' ? requestData._it : {};
        const contextCandidates = [binding, boundContext, requestData];

        const getContextValue = keys => {
            for (const key of keys) {
                for (const candidate of contextCandidates) {
                    const value = candidate?.[key];
                    if (value !== undefined && value !== null && value !== '') {
                        return value;
                    }
                }
            }
            return null;
        };

        const roleName = String(getContextValue(['roleName']) || '').trim();
        const parentEmail = String(getContextValue(['parent_eMail', 'eMail', 'email']) || '').trim().toLowerCase();
        const systemId = String(getContextValue(['systemId', 'parent_systemId']) || '').trim();
        const selectedUserName = String(getContextValue(['userName']) || '').trim();
        const systemType = getContextValue(['systemType']);

        audit.roleName = roleName || null;
        audit.targetUserEmail = parentEmail || null;
        audit.systemId = systemId || null;
        audit.targetUserName = selectedUserName || null;

        if (!roleName) {
            audit.details = 'Role is required.';
            await writeAuditLog(req, audit);
            req.error(400, 'Role is required.');
            return false;
        }

        if (systemType && systemType === SYSTEM_TYPE_BTP) {
            return true;
        }

        const { systems } = await buildUserSystemAggregate(req);
        const candidates = systems.filter(system => {
            const sameEmail = !parentEmail || system.parent_eMail === parentEmail;
            if (!sameEmail) {
                return false;
            }

            if (systemId) {
                return String(system.systemId || '').trim() === systemId;
            }

            if (selectedUserName) {
                return String(system.userName || '').trim() === selectedUserName;
            }

            return true;
        });

        const selectedSystem = candidates.find(system => system.systemType !== SYSTEM_TYPE_BTP)
            || candidates[0];

        if (!selectedSystem) {
            audit.details = 'Selected on-prem system was not found.';
            await writeAuditLog(req, audit);
            req.error(404, 'Selected on-prem system was not found.');
            return false;
        }

        if (selectedSystem.systemType === SYSTEM_TYPE_BTP) {
            audit.details = 'Could not resolve selected on-prem system context for role assignment.';
            await writeAuditLog(req, audit);
            req.error(400, 'Could not resolve selected on-prem system context for role assignment.');
            return false;
        }

        const destinationName = String(selectedSystem.destination || selectedSystem.systemId || '').trim();
        const userId = String(selectedSystem.userName || '').trim();
        audit.systemId = destinationName || audit.systemId;
        audit.targetUserName = userId || audit.targetUserName;

        if (!destinationName || !userId) {
            audit.details = 'Could not resolve destination or user ID for on-prem role assignment.';
            await writeAuditLog(req, audit);
            req.error(400, 'Could not resolve destination or user ID for on-prem role assignment.');
            return false;
        }

        await assignRoleInDestination(destinationName, userId, roleName);

        audit.status = 'SUCCESS';
        audit.details = null;
        await writeAuditLog(req, audit);
        return true;
    } catch (err) {
        audit.details = getErrorText(err);
        await writeAuditLog(req, audit);
        req.error(err.code || 500, err.message);
        return false;
    }
}

async function removeRole(req) {
    const audit = {
        action: 'REMOVE_ROLE',
        status: 'FAILED',
        actorEmail: getActorEmail(req),
        targetUserEmail: null,
        targetUserName: null,
        roleName: null,
        systemId: null,
        details: null,
        correlationId: getCorrelationId(req)
    };

    let isOnPremTarget = false;
    try {
        const mergedFilters = getMergedRequestContext(req);
        const binding = req.params?.[0] || {};
        const requestData = req.data || {};
        const boundContext = requestData._it && typeof requestData._it === 'object' ? requestData._it : {};
        const contextCandidates = [mergedFilters, binding, boundContext, requestData];

        const getContextValue = keys => {
            for (const key of keys) {
                for (const candidate of contextCandidates) {
                    const value = candidate?.[key];
                    if (value !== undefined && value !== null && value !== '') {
                        return value;
                    }
                }
            }
            return null;
        };

        const parentEmail = getContextValue(['parent_eMail', 'eMail', 'email']);
        const parentSystemId = getContextValue(['parent_systemId', 'systemId']);
        const authorizationId = getContextValue(['authorization_ID', 'authorizationId']);
        const authorizationName = getContextValue(['authorizationName', 'name', 'roleName']);

        audit.targetUserEmail = String(parentEmail || '').trim().toLowerCase() || null;
        audit.systemId = String(parentSystemId || '').trim() || null;
        audit.roleName = String(authorizationName || '').trim() || null;

        if (!parentEmail || !parentSystemId) {
            audit.details = 'Could not resolve selected system context for role removal.';
            await writeAuditLog(req, audit);
            req.error(400, 'Could not resolve selected system context for role removal.');
            return false;
        }

        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(system => system.parent_eMail === String(parentEmail).toLowerCase()
            && system.systemId === parentSystemId);

        if (!parentSystem) {
            audit.details = 'Selected system for role removal was not found.';
            await writeAuditLog(req, audit);
            req.error(404, 'Selected system for role removal was not found.');
            return false;
        }

        audit.targetUserName = String(parentSystem.userName || '').trim() || null;
        audit.systemId = String(parentSystem.systemId || parentSystem.destination || '').trim() || audit.systemId;

        if (parentSystem.systemType !== SYSTEM_TYPE_BTP) {
            isOnPremTarget = true;
            let roleName = String(authorizationName || '').trim();
            const destinationName = String(parentSystem.destination || parentSystem.systemId || '').trim();
            const onPremUserId = String(parentSystem.userName || '').trim();
            audit.systemId = destinationName || audit.systemId;
            audit.targetUserName = onPremUserId || audit.targetUserName;

            if (!destinationName || !onPremUserId) {
                audit.details = 'Could not resolve destination or on-prem user for role removal.';
                await writeAuditLog(req, audit);
                req.error(400, 'Could not resolve destination or on-prem user for role removal.');
                return false;
            }

            if (!roleName && authorizationId !== undefined && authorizationId !== null) {
                const roles = await getUserRolesFromDestination(destinationName, onPremUserId);
                const matchedRole = roles.find(role => role.authorization_ID === Number(authorizationId));
                roleName = String(matchedRole?.authorizationName || '').trim();
            }

            if (!roleName) {
                audit.details = 'Could not resolve target role name for removal.';
                await writeAuditLog(req, audit);
                req.error(400, 'Could not resolve target role name for removal.');
                return false;
            }

            audit.roleName = roleName;

            await removeRoleInDestination(destinationName, onPremUserId, roleName);

            audit.status = 'SUCCESS';
            audit.details = null;
            await writeAuditLog(req, audit);
            return true;
        }

        const btpUser = await findBtpUser(parentSystem.userName, parentSystem.origin_originKey);
        if (!btpUser) {
            audit.details = 'BTP user for selected system was not found.';
            await writeAuditLog(req, audit);
            req.error(404, 'BTP user for selected system was not found.');
            return false;
        }

        const authData = await getAuthorizationsAndMap();
        let groupIdentifier = null;

        if (authorizationId !== undefined && authorizationId !== null) {
            groupIdentifier = authData.groupIdentifierByAuthId[authorizationId]
                || authData.groupIdentifierByName[authData.groupNameByAuthId[authorizationId]];
        }

        if (!groupIdentifier && authorizationName) {
            groupIdentifier = authData.groupIdentifierByName[authorizationName] || authorizationName;
        }

        if (!groupIdentifier) {
            audit.details = 'Could not resolve target authorization for removal.';
            await writeAuditLog(req, audit);
            req.error(400, 'Could not resolve target authorization for removal.');
            return false;
        }

        await removeUserFromGroup(groupIdentifier, btpUser.id);

        audit.roleName = audit.roleName || String(groupIdentifier || '').trim() || null;
        audit.status = 'SUCCESS';
        audit.details = null;
        await writeAuditLog(req, audit);

        return true;
    } catch (err) {
        if (!isOnPremTarget && isBenignRemoveError(err)) {
            audit.status = 'SUCCESS';
            audit.details = 'Role already absent or not assigned.';
            await writeAuditLog(req, audit);
            return true;
        }

        audit.details = getErrorText(err);
        await writeAuditLog(req, audit);
        req.error(err.code || 500, err.message);
        return false;
    }
}

async function refreshData() {
    return true;
}

async function useBtpUsers() {
    configuredDestinations.clear();
    selectedDestination = null;
    return true;
}

async function readDestinations(req) {
    try {
        const rows = Array.from(configuredDestinations)
            .sort((destinationA, destinationB) => destinationA.localeCompare(destinationB))
            .map(destination => ({
                name: destination,
                isSelected: destination === selectedDestination
            }));
        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readSystemTypes(req) {
    try {
        const rows = [
            { name: SYSTEM_TYPE_BTP },
            { name: SYSTEM_TYPE_ON_PREM }
        ];
        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readAuditActionValues(req) {
    try {
        const rows = [
            { name: 'ASSIGN_ROLE' },
            { name: 'REMOVE_ROLE' }
        ];
        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readAuditStatusValues(req) {
    try {
        const rows = [
            { name: 'SUCCESS' },
            { name: 'FAILED' }
        ];
        return applyRequestFilters(rows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function addDestination(req) {
    try {
        const destinationName = (req.data.destinationName || '').trim();
        if (!destinationName) {
            req.error(400, 'Destination name is required.');
            return false;
        }

        // Treat destinations exposing SCIM /Users as BTP subaccounts; others remain on-prem destinations.
        let isBtpDestination = false;
        try {
            await executeHttpRequest(
                { destinationName },
                {
                    method: 'GET',
                    url: '/Users?count=1&startIndex=1',
                    headers: {
                        Accept: 'application/json'
                    }
                }
            );
            isBtpDestination = true;
        } catch (_err) {
            isBtpDestination = false;
        }

        // Keep existing behavior: every added destination remains available for on-prem flows.
        // If it is also a BTP SCIM destination, track it additionally for cross-subaccount user fetch.
        configuredDestinations.add(destinationName);

        if (isBtpDestination) {
            configuredBtpDestinations.add(destinationName);
        }

        if (!selectedDestination) {
            selectedDestination = destinationName;
        }

        return true;
    } catch (err) {
        req.error(err.code || 500, err.message);
        return false;
    }
}

async function setDestination(req) {
    try {
        const destinationName = (req.data.destinationName || '').trim();
        if (!destinationName) {
            req.error(400, 'Destination name is required.');
            return false;
        }

        if (!configuredDestinations.has(destinationName)) {
            req.error(404, 'No destination is configured. Use Add Destination first.');
            return false;
        }

        selectedDestination = destinationName;
        return true;
    } catch (err) {
        req.error(err.code || 500, err.message);
        return false;
    }
}

async function readAuthorizationUsers(req) {
    try {
        const mergedFilters = getMergedRequestContext(req);

        const parentEmail = mergedFilters.parent_eMail;
        const parentSystemId = mergedFilters.parent_systemId || mergedFilters.systemId;
        // authorization_ID is the actual key on the parent SystemAuthorization
        const authorizationId = mergedFilters.authorization_ID;
        // roleName may be resolved by CAP from the composition `on` condition — use it if present
        let roleName = mergedFilters.roleName
            || mergedFilters.authorizationName
            || mergedFilters.authorization;

        if (!parentSystemId) {
            return applyCountAndPagination([], req);
        }

        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(s => {
            const sameSystem = s.systemId === parentSystemId;
            const sameEmail = !parentEmail || s.parent_eMail === String(parentEmail).toLowerCase();
            return sameSystem && sameEmail;
        });

        if (!parentSystem || parentSystem.systemType === SYSTEM_TYPE_BTP) {
            return applyCountAndPagination([], req);
        }

        const destinationName = String(parentSystem.destination || parentSystem.systemId || '').trim();
        const onPremUserId = String(parentSystem.userName || '').trim();

        if (!destinationName || !onPremUserId) {
            return applyCountAndPagination([], req);
        }

        // If CAP didn't resolve roleName from the composition condition, derive it
        // by fetching the user's assigned roles and matching by authorization_ID
        if (!roleName && authorizationId !== undefined && authorizationId !== null) {
            const roles = await getUserRolesFromDestination(destinationName, onPremUserId);
            const matchedRole = roles.find(r => r.authorization_ID === Number(authorizationId));
            roleName = matchedRole?.authorizationName;
        }

        if (!roleName) {
            return applyCountAndPagination([], req);
        }

        // Fetch all users assigned to this role from ZPTG_USER_ROLES
        const roleNameLiteral = buildODataKeyLiteral(roleName);
        const url = encodeURI(`${externalRolesPath}?$filter=RoleName eq '${roleNameLiteral}'&$format=json`);

        const response = await executeHttpRequest(
            { destinationName },
            { method: 'GET', url }
        );

        const payload = response?.data;
        const rows = payload?.d?.results || payload?.value || [];

        // DEBUG: log first row to verify field names returned by ABAP CDS
        if (rows.length > 0) {
            console.log('[readAuthorizationUsers] sample row keys:', Object.keys(rows[0]));
        } else {
            console.log('[readAuthorizationUsers] no rows returned for roleName:', roleName);
        }

        const mappedRows = rows.map(row => ({
            parent_eMail:    String(parentEmail || parentSystem.parent_eMail || '').toLowerCase(),
            parent_systemId: parentSystemId,
            roleName:        roleName,
            userName:        pickFirst(row, ['Username', 'UNAME', 'uname', 'username']) || '',
            fullName:        pickFirst(row, ['FullName', 'FULLNAME', 'fullName', 'full_name']) || '',
            fromDate:        pickFirst(row, ['FromDate', 'FROM_DAT', 'from_dat', 'fromDate']) || '',
            toDate:          pickFirst(row, ['ToDate', 'TO_DAT', 'to_dat', 'toDate']) || ''
        }));

        return applyCountAndPagination(mappedRows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readAuthorizationObjects(req) {
    try {
        const mergedFilters = getMergedRequestContext(req);

        const parentEmail = mergedFilters.parent_eMail;
        const parentSystemId = mergedFilters.parent_systemId || mergedFilters.systemId;
        const authorizationId = mergedFilters.authorization_ID;
        let roleName = mergedFilters.roleName
            || mergedFilters.authorizationName
            || mergedFilters.authorization;

        if (!parentSystemId) {
            return applyCountAndPagination([], req);
        }

        // Always resolve destination from parent system context.
        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(s => {
            const sameSystem = s.systemId === parentSystemId;
            const sameEmail = !parentEmail || s.parent_eMail === String(parentEmail).toLowerCase();
            return sameSystem && sameEmail;
        });

        if (!parentSystem || parentSystem.systemType === SYSTEM_TYPE_BTP) {
            return applyCountAndPagination([], req);
        }

        let destinationName = String(parentSystem.destination || parentSystem.systemId || '').trim();
        const onPremUserId = String(parentSystem.userName || '').trim();
        if (!destinationName) {
            return applyCountAndPagination([], req);
        }

        if (!roleName && authorizationId !== undefined && authorizationId !== null) {
            if (!onPremUserId) {
                return applyCountAndPagination([], req);
            }

            const roles = await getUserRolesFromDestination(destinationName, onPremUserId);
            const matchedRole = roles.find(r => r.authorization_ID === Number(authorizationId));
            roleName = matchedRole?.authorizationName;
        }

        if (!roleName) {
            return applyCountAndPagination([], req);
        }

        const roleNameLiteral = buildODataKeyLiteral(roleName);
        const url = encodeURI(`${externalRoleAuthObjectsPath}?$filter=RoleName eq '${roleNameLiteral}'&$format=json`);

        console.log('[readAuthorizationObjects] context', {
            parentEmail,
            parentSystemId,
            authorizationId,
            resolvedRoleName: roleName,
            destinationName,
            url
        });

        const response = await executeHttpRequest(
            { destinationName },
            { method: 'GET', url }
        );

        const payload = response?.data;
        const rows = payload?.d?.results || payload?.value || [];

        console.log('[readAuthorizationObjects] fetched rows:', rows.length);

        const mappedRows = rows.map(row => ({
            parent_eMail: String(parentEmail || parentSystem.parent_eMail || '').toLowerCase(),
            parent_systemId: parentSystemId,
            roleName,
            counter: String(pickFirst(row, ['Counter', 'COUNTER', 'counter']) || ''),
            object: String(pickFirst(row, ['Object', 'OBJECT', 'object']) || ''),
            auth: String(pickFirst(row, ['Auth', 'AUTH', 'auth']) || ''),
            field: String(pickFirst(row, ['Field', 'FIELD', 'field']) || ''),
            lowValue: String(pickFirst(row, ['LowValue', 'LOWVALUE', 'LOW', 'low', 'lowValue']) || ''),
            highValue: String(pickFirst(row, ['HighValue', 'HIGHVALUE', 'HIGH', 'high', 'highValue']) || '')
        }));

        return applyCountAndPagination(mappedRows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

async function readRoleMenuItems(req) {
    try {
        const mergedFilters = getMergedRequestContext(req);

        const parentEmail = mergedFilters.parent_eMail;
        const parentSystemId = mergedFilters.parent_systemId || mergedFilters.systemId;
        const authorizationId = mergedFilters.authorization_ID;
        let roleName = mergedFilters.roleName
            || mergedFilters.authorizationName
            || mergedFilters.authorization;

        if (!parentSystemId) {
            return applyCountAndPagination([], req);
        }

        const { systems } = await buildUserSystemAggregate(req);
        const parentSystem = systems.find(s => {
            const sameSystem = s.systemId === parentSystemId;
            const sameEmail = !parentEmail || s.parent_eMail === String(parentEmail).toLowerCase();
            return sameSystem && sameEmail;
        });

        if (!parentSystem || parentSystem.systemType === SYSTEM_TYPE_BTP) {
            return applyCountAndPagination([], req);
        }

        const destinationName = String(parentSystem.destination || parentSystem.systemId || '').trim();
        const onPremUserId = String(parentSystem.userName || '').trim();

        if (!destinationName) {
            return applyCountAndPagination([], req);
        }

        if (!roleName && authorizationId !== undefined && authorizationId !== null) {
            if (!onPremUserId) {
                return applyCountAndPagination([], req);
            }

            const roles = await getUserRolesFromDestination(destinationName, onPremUserId);
            const matchedRole = roles.find(r => r.authorization_ID === Number(authorizationId));
            roleName = matchedRole?.authorizationName;
        }

        if (!roleName) {
            return applyCountAndPagination([], req);
        }

        const roleNameLiteral = buildODataKeyLiteral(roleName);
        const url = encodeURI(`${externalRoleMenuPath}?$filter=RoleName eq '${roleNameLiteral}'&$format=json`);

        const response = await executeHttpRequest(
            { destinationName },
            { method: 'GET', url }
        );

        const payload = response?.data;
        const rows = payload?.d?.results || payload?.value || [];

        const mappedRows = rows.map((row, index) => ({
            parent_eMail: String(parentEmail || parentSystem.parent_eMail || '').toLowerCase(),
            parent_systemId: parentSystemId,
            roleName,
            objectId: String(pickFirst(row, ['ObjectId', 'OBJECT_ID', 'OBJECTID', 'object_id', 'objectId']) || index + 1),
            type: String(pickFirst(row, ['Type', 'TYPE', 'ReportType', 'REPORTTYPE', 'reporttype']) || ''),
            object: String(pickFirst(row, ['Object', 'OBJECT', 'Report', 'REPORT', 'report']) || ''),
            text: String(pickFirst(row, ['Text', 'TEXT', 'Description', 'DESCRIPTION', 'description']) || ''),
            sortOrder: String(pickFirst(row, ['SortOrder', 'SORT_ORDER', 'sort_order']) || '')
        }));

        mappedRows.sort((a, b) => {
            const left = Number(a.sortOrder || 0);
            const right = Number(b.sortOrder || 0);
            return left - right;
        });

        return applyCountAndPagination(mappedRows, req);
    } catch (err) {
        req.error(err.code || 500, err.message);
    }
}

module.exports = {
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
};
