using user.mngr.srv.UserMngrService as srv from './service';

annotate srv.User with @(UI : {
    Identification  : [{Value : eMail}],
    HeaderInfo      : {
        $Type          : 'UI.HeaderInfoType',
        TypeName       : 'User',
        TypeNamePlural : 'Users',
        Title          : {
            $Type : 'UI.DataField',
            Value : eMail
        },
        Description    : {
            $Type : 'UI.DataField',
            Value : displayName
        }
    },
    SelectionFields : [
        eMail,
        userName,
        systemType,
        destination
    ],
    LineItem        : [
        {
            $Type : 'UI.DataField',
            Value : eMail
        },
        {
            $Type : 'UI.DataField',
            Value : userName
        },
        {
            $Type : 'UI.DataField',
            Value : displayName
        },
        {
            $Type : 'UI.DataField',
            Value : eMail
        },
        {
            $Type : 'UI.DataField',
            Value : externalId
        },
        {
            $Type              : 'UI.DataFieldForAction',
            Label              : 'Add System',
            Action             : 'user.mngr.srv.UserMngrService.addDestination',
            InvocationGrouping : #Isolated
        }
    ]
});

annotate srv.User with actions {
    setDestination @(
        cds.odata.bindingparameter.name: '_it',
        Core.OperationAvailable : true,
        Common : {
            SideEffects : {
                $Type          : 'Common.SideEffectsType',
                TargetEntities : ['_it']
            }
        }
    );

    addDestination @(
        cds.odata.bindingparameter.name: '_it',
        Core.OperationAvailable : true,
        Common : {
            SideEffects : {
                $Type          : 'Common.SideEffectsType',
                TargetEntities : ['_it']
            }
        }
    )
};

annotate srv.User with @(UI : {
    FieldGroup #General : {
        $Type : 'UI.FieldGroupType',
        Data  : [
            {
                $Type : 'UI.DataField',
                Value : eMail,
            },
            {
                $Type : 'UI.DataField',
                Value : userName,
            },
            {
                $Type : 'UI.DataField',
                Value : displayName,
            },
            {
                $Type : 'UI.DataField',
                Value : externalId,
            }
        ]
    },
    Facets              : [
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'General',
            Label  : 'General',
            Target : '@UI.FieldGroup#General',
        },
        {
            $Type  : 'UI.ReferenceFacet',
            Label  : 'Systems',
            ID     : 'Systems',
            Target : 'systems/@UI.LineItem#Systems',
        }
    ]
});

annotate srv.UserSystem with @(UI : {
    HeaderInfo          : {
        $Type          : 'UI.HeaderInfoType',
        TypeName       : 'System',
        TypeNamePlural : 'Systems',
        Title          : {
            $Type : 'UI.DataField',
            Value : systemId
        },
        Description    : {
            $Type : 'UI.DataField',
            Value : systemType
        }
    },
    Identification      : [
        {
            $Type  : 'UI.DataFieldForAction',
            Label  : 'Assign Role',
            Action : 'user.mngr.srv.UserMngrService.assignRole'
        },
        {
            $Type  : 'UI.DataFieldForAction',
            Label  : 'Assign On-Prem Role',
            Action : 'user.mngr.srv.UserMngrService.assignOnPremRole'
        }
    ],
    LineItem #Systems   : [
        {
            $Type  : 'UI.DataFieldForAction',
            Label  : 'Create User',
            Action : 'user.mngr.srv.UserMngrService.createUser',
            InvocationGrouping : #Isolated
        },
        {
            $Type : 'UI.DataField',
            Value : systemId
        },
        {
            $Type : 'UI.DataField',
            Value : systemType
        },
        {
            $Type : 'UI.DataField',
            Value : userName
        },
        {
            $Type : 'UI.DataField',
            Value : destination
        }
    ],
    Facets              : [
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'General',
            Label  : 'General',
            Target : '@UI.FieldGroup#General',
        },
        {
            $Type  : 'UI.ReferenceFacet',
            Label  : 'Roles',
            ID     : 'Roles',
            Target : 'authorizations/@UI.LineItem#Authorizations',
        }
    ],
    FieldGroup #General : {
        $Type : 'UI.FieldGroupType',
        Data  : [
            {
                $Type : 'UI.DataField',
                Value : parent_eMail,
            },
            {
                $Type : 'UI.DataField',
                Value : systemId,
            },
            {
                $Type : 'UI.DataField',
                Value : systemType,
            },
            {
                $Type : 'UI.DataField',
                Value : userName,
            }
        ]
    }
});

annotate srv.UserSystem with actions {
    assignRole @(
        cds.odata.bindingparameter.name: '_it',
        Core.OperationAvailable : canManageBtpRoles,
        Common : {
            SideEffects : {
                $Type          : 'Common.SideEffectsType',
                TargetEntities : ['_it/authorizations']
            }
        }
    );

    assignOnPremRole @(
        cds.odata.bindingparameter.name: '_it',
        Core.OperationAvailable : canManageOnPremRoles,
        Common : {
            SideEffects : {
                $Type          : 'Common.SideEffectsType',
                TargetEntities : ['_it/authorizations']
            }
        }
    )
};

annotate srv.SystemAuthorization with @(UI : {
    HeaderInfo               : {
        $Type          : 'UI.HeaderInfoType',
        TypeName       : 'Role',
        TypeNamePlural : 'Roles',
        Title          : {
            $Type : 'UI.DataField',
            Value : authorizationName
        },
        Description    : {
            $Type : 'UI.DataField',
            Value : authorizationDescription
        }
    },
    LineItem #Authorizations : [
        {
            $Type : 'UI.DataField',
            Value : authorizationName
        },
        {
            $Type : 'UI.DataField',
            Value : authorizationDescription
        },
        {
            $Type  : 'UI.DataFieldForAction',
            Label  : 'Remove Role',
            Action : 'user.mngr.srv.UserMngrService.removeRole',
            InvocationGrouping : #Isolated
        }
    ]
});

annotate srv.SystemAuthorization with actions {
    removeRole @(
        cds.odata.bindingparameter.name: '_it',
        Core.OperationAvailable : canRemoveRole,
        Common : {
            IsActionCritical : true,
            SideEffects : {
                $Type          : 'Common.SideEffectsType',
                TargetEntities : [
                    '_it/parent/authorizations'
                ]
            }
        }
    )
};

annotate user.mngr.srv.RoleSelectionID @(
    title  : 'Role',
    Common : {
        ValueList                : {
            $Type          : 'Common.ValueListType',
            CollectionPath : 'Authorization',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : authorization_ID,
                    ValueListProperty : 'ID',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'name',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'description',
                }
            ],
        },
        ValueListWithFixedValues : true,
    }
);

annotate user.mngr.srv.DestinationName @(
    title  : 'System',
    Common : {
        ValueList                : {
            $Type          : 'Common.ValueListType',
            CollectionPath : 'Destination',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : destinationName,
                    ValueListProperty : 'name',
                }
            ],
        },
        ValueListWithFixedValues : true,
    }
);

annotate user.mngr.srv.OnPremRoleName @(
    title  : 'Role',
    Common : {
        ValueList                : {
            $Type          : 'Common.ValueListType',
            CollectionPath : 'OnPremRole',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : roleName,
                    ValueListProperty : 'name',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'description',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'roleType',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'systemId',
                }
            ],
        },
        ValueListWithFixedValues : true,
    }
);

annotate user.mngr.srv.CreateUserTarget @(
    title  : 'Target System',
    Common : {
        ValueList                : {
            $Type          : 'Common.ValueListType',
            CollectionPath : 'IdP',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : target,
                    ValueListProperty : 'originKey',
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'name',
                }
            ],
        },
        ValueListWithFixedValues : true,
    }
);

annotate srv.OnPremRole with {
    name        @(title : 'Role') @readonly;
    roleType    @(title : 'Role Type') @readonly;
    description @(title : 'Description') @readonly;
    systemId    @(title : 'System') @readonly;
};

annotate srv.SystemAuthorization with @(UI : {
    FieldGroup #General : {
        $Type : 'UI.FieldGroupType',
        Data  : [
            {
                $Type : 'UI.DataField',
                Value : authorizationName,
            },
            {
                $Type : 'UI.DataField',
                Value : authorizationDescription,
            }
        ]
    },
    Facets              : [
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'General',
            Label  : 'General',
            Target : '@UI.FieldGroup#General',
        },
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'Menu',
            Label  : 'Menu',
            Target : 'menuItems/@UI.LineItem#MenuItems',
        },
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'AuthObjects',
            Label  : 'Authorization Objects',
            Target : 'authObjects/@UI.LineItem#AuthObjects',
        },
        {
            $Type  : 'UI.ReferenceFacet',
            ID     : 'Users',
            Label  : 'Users',
            Target : 'users/@UI.LineItem#Users',
        }
    ]
});

annotate srv.AuthorizationObject with @(UI : {
    LineItem #AuthObjects : [
        {
            $Type : 'UI.DataField',
            Value : object
        },
        {
            $Type : 'UI.DataField',
            Value : auth
        },
        {
            $Type : 'UI.DataField',
            Value : field
        },
        {
            $Type : 'UI.DataField',
            Value : lowValue
        }
    ]
});

annotate srv.AuthorizationObject with {
    object          @(title : 'Object') @readonly;
    auth            @(title : 'Auth') @readonly;
    field           @(title : 'Field') @readonly;
    lowValue        @(title : 'Value') @readonly;
    highValue       @(title : 'High Value') @readonly;
    counter         @UI.Hidden;
    roleName        @UI.Hidden;
    parent_eMail    @UI.Hidden;
    parent_systemId @UI.Hidden;
};

annotate srv.RoleMenuItem with @(UI : {
    LineItem #MenuItems : [
        {
            $Type : 'UI.DataField',
            Value : type
        },
        {
            $Type : 'UI.DataField',
            Value : object
        },
        {
            $Type : 'UI.DataField',
            Value : text
        }
    ]
});

annotate srv.RoleMenuItem with {
    type            @(title : 'Type') @readonly;
    object          @(title : 'Object') @readonly;
    text            @(title : 'Text') @readonly;
    objectId        @UI.Hidden;
    sortOrder       @UI.Hidden;
    roleName        @UI.Hidden;
    parent_eMail    @UI.Hidden;
    parent_systemId @UI.Hidden;
};

annotate srv.AuthorizationUser with @(UI : {
    LineItem #Users : [
        {
            $Type : 'UI.DataField',
            Value : userName
        },
        {
            $Type : 'UI.DataField',
            Value : fullName
        }
    ]
});

annotate srv.AuthorizationUser with {
    userName        @(title : 'Username') @readonly;
    fullName        @(title : 'Full Name') @readonly;
    fromDate        @(title : 'Valid From') @readonly;
    toDate          @(title : 'Valid To') @readonly;
    roleName        @UI.Hidden;
    parent_eMail    @UI.Hidden;
    parent_systemId @UI.Hidden;
};

annotate srv.User with {
    userName    @(title : 'User Name') @readonly;
    systemType  @(title : 'System Type') @readonly;
    systemType  @(
        Common : {
            ValueList                : {
                $Type          : 'Common.ValueListType',
                CollectionPath : 'SystemType',
                Parameters     : [
                    {
                        $Type             : 'Common.ValueListParameterInOut',
                        LocalDataProperty : systemType,
                        ValueListProperty : 'name',
                    }
                ],
            },
            ValueListWithFixedValues : true,
        }
    );
    destination @(title : 'Systems') @readonly;
    destination @(
        Common : {
            ValueList                : {
                $Type          : 'Common.ValueListType',
                CollectionPath : 'Destination',
                Parameters     : [
                    {
                        $Type             : 'Common.ValueListParameterInOut',
                        LocalDataProperty : destination,
                        ValueListProperty : 'name',
                    }
                ],
            },
            ValueListWithFixedValues : true,
        }
    );
    externalId  @(title : 'External ID') @readonly;
    firstName   @(title : 'First Name') @readonly;
    lastName    @(title : 'Last Name') @readonly;
    displayName @(title : 'Name')  @readonly;
    eMail       @(title : 'e-Mail') @readonly;
};

annotate srv.User @(Capabilities : {
    Insertable : false,
    Deletable  : false,
    Updatable  : false
});

annotate srv.User @(Capabilities.NavigationRestrictions : {
    RestrictedProperties : [{
        NavigationProperty : systems,
        InsertRestrictions : {
            Insertable : false
        },
        DeleteRestrictions : {
            Deletable : false
        },
        UpdateRestrictions : {
            Updatable : false
        }
    }]
});

annotate srv.UserSystem with {
    parent_eMail     @(title : 'e-Mail') @readonly;
    systemId         @(title : 'System') @readonly;
    systemType       @(title : 'System Type') @readonly;
    canManageBtpRoles @UI.Hidden;
    canManageOnPremRoles @UI.Hidden;
    origin_originKey @(title : 'Origin') @readonly;
    destination      @(title : 'Destination') @readonly;
    userName         @(title : 'User Name') @readonly;
};

annotate srv.SystemAuthorization with {
    parent        @(
        title     : 'System',
        UI.Hidden : true
    );
    authorization_ID @(
        title     : 'Authorization ID',
        UI.Hidden : true
    );
    authorizationName @(title : 'Role');
    authorizationDescription @(title : 'Role Description');
    canRemoveRole            @UI.Hidden;
    authorization @(
        title  : 'Authorization',
        Common : {
            Text                     : {
                $value                 : authorization.name,
                ![@UI.TextArrangement] : #TextOnly
            },
            ValueList                : {
                $Type          : 'Common.ValueListType',
                CollectionPath : 'Authorization',
                Parameters     : [{
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : authorization_ID,
                    ValueListProperty : 'ID',
                }, ],
            },
            ValueListWithFixedValues : true,
            FieldControl             : #Mandatory
        }
    );
};

annotate srv.SystemAuthorization @(Common.SideEffects #AuthorizationChanged : {
    $Type            : 'Common.SideEffectsType',
    SourceProperties : [authorization_ID],
    TargetEntities   : [authorization]
});

annotate srv.SystemAuthorization @(Capabilities : {
    SearchRestrictions : {
        $Type      : 'Capabilities.SearchRestrictionsType',
        Searchable : true
    },
    Insertable         : true,
    Deletable          : true,
    Updatable          : true
});

annotate srv.IdP with {
    originKey @(
        title       : 'IdP Key',
        Common.Text : {
            $value                 : name,
            ![@UI.TextArrangement] : #TextOnly
        }
    );
    name      @(title : 'Origin IdP');
};

annotate srv.Authorization with {
    ID          @(
        title       : 'Authorization',
        Common.Text : {
            $value                 : name,
            ![@UI.TextArrangement] : #TextOnly
        }
    );
    name        @(
        title     : 'Authorization',
        Ui.Hidden : true
    )           @readonly;
    description @(title : 'Description')  @readonly;
};

annotate srv.AuditLog with @(UI : {
    HeaderInfo : {
        $Type          : 'UI.HeaderInfoType',
        TypeName       : 'Audit Log',
        TypeNamePlural : 'Audit Logs',
        Title          : {
            $Type : 'UI.DataField',
            Value : action
        },
        Description    : {
            $Type : 'UI.DataField',
            Value : targetUserEmail
        }
    },
    SelectionFields : [
        createdAt,
        action,
        status,
        actorEmail,
        targetUserEmail,
        roleName,
        systemId
    ],
    LineItem : [
        { $Type : 'UI.DataField', Value : action },
        { $Type : 'UI.DataField', Value : status },
        { $Type : 'UI.DataField', Value : actorEmail},
        { $Type : 'UI.DataField', Value : targetUserEmail },
        { $Type : 'UI.DataField', Value : targetUserName },
        { $Type : 'UI.DataField', Value : roleName },
        { $Type : 'UI.DataField', Value : systemId },
        { $Type : 'UI.DataField', Value : createdAt },
        { $Type : 'UI.DataField', Value : details }
    ]
});

annotate srv.AuditLog with {
    action          @(
        title  : 'Action',
        Common : {
            ValueList : {
                $Type          : 'Common.ValueListType',
                CollectionPath : 'AuditActionValue',
                Parameters     : [{
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : action,
                    ValueListProperty : 'name',
                }]
            },
            ValueListWithFixedValues : true
        }
    ) @readonly;
    status          @(
        title  : 'Status',
        Common : {
            ValueList : {
                $Type          : 'Common.ValueListType',
                CollectionPath : 'AuditStatusValue',
                Parameters     : [{
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : status,
                    ValueListProperty : 'name',
                }]
            },
            ValueListWithFixedValues : true
        }
    ) @readonly;
    actorEmail      @(title : 'Performed by') @readonly;
    targetUserEmail @(title : 'Target User Email') @readonly;
    targetUserName  @(title : 'Target User Name') @readonly;
    roleName        @(title : 'Role Name') @readonly;
    systemId        @(title : 'System') @readonly;
    details         @(title : 'Details') @readonly;
    correlationId   @(title : 'Correlation ID') @readonly;
};

annotate srv.AuditLog @(Capabilities : {
    Insertable : false,
    Deletable  : false,
    Updatable  : false
});
