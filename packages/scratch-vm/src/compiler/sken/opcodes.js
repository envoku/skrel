/**
 * Opcode table for sken IR. Unknown opcodes become {kind:'opaque'}.
 * jsgen keeps compiler/opcodes.js and still fail-closes.
 */

const HATS = {
    event_whenflagclicked: true,
    control_start_as_clone: true,
    event_whenbroadcastreceived: true,
    event_whenkeypressed: true,
    event_whenthisspriteclicked: true,
    event_whenstageclicked: true,
    event_whenbackdropswitchesto: true,
    event_whengreaterthan: true,
    event_whentouchingobject: true
};

const COMMANDS = {
    control_repeat: true,
    control_repeat_until: true,
    control_while: true,
    control_forever: true,
    control_if: true,
    control_if_else: true,
    control_stop: true,
    control_wait: true,
    control_all_at_once: true,
    control_create_clone_of: true,
    control_delete_this_clone: true,
    data_setvariableto: true,
    data_changevariableby: true,
    motion_changexby: true,
    motion_changeyby: true,
    motion_setx: true,
    motion_sety: true,
    motion_gotoxy: true,
    motion_pointindirection: true,
    motion_turnright: true,
    motion_turnleft: true,
    motion_movesteps: true,
    motion_setrotationstyle: true,
    motion_ifonedgebounce: true,
    motion_glidesecstoxy: true,
    looks_show: true,
    looks_hide: true,
    looks_setsizeto: true,
    looks_changesizeby: true,
    looks_switchcostumeto: true,
    looks_nextcostume: true,
    looks_seteffectto: true,
    looks_changeeffectby: true,
    looks_cleargraphiceffects: true,
    event_broadcast: true,
    event_broadcastandwait: true,
    data_addtolist: true,
    data_replaceitemoflist: true,
    data_deletealloflist: true,
    procedures_call: true
};

const REPORTERS = {
    operator_add: true,
    operator_subtract: true,
    operator_multiply: true,
    operator_divide: true,
    operator_lt: true,
    operator_equals: true,
    operator_gt: true,
    operator_and: true,
    operator_or: true,
    operator_not: true,
    operator_random: true,
    operator_mod: true,
    operator_round: true,
    operator_mathop: true,
    data_variable: true,
    argument_reporter_string_number: true,
    argument_reporter_boolean: true,
    math_number: true,
    math_integer: true,
    math_whole_number: true,
    math_positive_number: true,
    math_angle: true,
    text: true,
    motion_xposition: true,
    motion_yposition: true,
    motion_direction: true,
    looks_size: true,
    looks_costumenumbername: true,
    sensing_touchingobject: true
};

const isHat = opcode => Object.prototype.hasOwnProperty.call(HATS, opcode);
const isCommand = opcode => Object.prototype.hasOwnProperty.call(COMMANDS, opcode);
const isReporter = opcode => Object.prototype.hasOwnProperty.call(REPORTERS, opcode);
const isSupported = opcode => isHat(opcode) || isCommand(opcode) || isReporter(opcode);

module.exports = {
    HATS,
    COMMANDS,
    REPORTERS,
    isHat,
    isCommand,
    isReporter,
    isSupported,
    opaqueUnknown: true
};
