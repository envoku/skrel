jq '
    if .name != "@skrel/gui-standalone" then
        .name = "@skrel/gui-standalone" |
        del(.peerDependencies) |
        .exports."." = .exports."./standalone" |
        del(.exports."./standalone")
    else
        .
    end
' ./packages/scratch-gui/package.json | npx sponge ./packages/scratch-gui/package.json