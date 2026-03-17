sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension"
], function (ControllerExtension) {
    "use strict";

    return ControllerExtension.extend("usermngr.ext.controller.UserSystemObjectPageExt", {
        override: {
            editFlow: {
                onAfterActionExecution: function (mParameters) {
                    var sActionName = String(
                        (mParameters && (mParameters.actionName || mParameters.sActionName || mParameters.name)) || ""
                    );

                    if (sActionName.indexOf("removeRole") === -1) {
                        return;
                    }

                    var oExtensionAPI = this.base.getExtensionAPI && this.base.getExtensionAPI();
                    if (oExtensionAPI && oExtensionAPI.refresh) {
                        oExtensionAPI.refresh();
                    }
                }
            }
        }
    });
});
