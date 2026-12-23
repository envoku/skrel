/**
 * Opcodes the JS compiler can emit. Anything else falls back to the interpreter.
 */

const HATS = {
    event_whenflagclicked: true,
    control_start_as_clone: true,
    procedures_definition: true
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
    control_wait_until: true,
    control_all_at_once: true,
    control_create_clone_of: true,
    control_delete_this_clone: true,
    control_for_each: true,
    control_incr_counter: true,
    control_clear_counter: true,
    data_setvariableto: true,
    data_changevariableby: true,
    data_addtolist: true,
    data_deleteoflist: true,
    data_deletealloflist: true,
    data_insertatlist: true,
    data_replaceitemoflist: true,
    looks_say: true,
    looks_think: true,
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
    operator_join: true,
    operator_letter_of: true,
    operator_length: true,
    operator_contains: true,
    operator_mod: true,
    operator_round: true,
    operator_mathop: true,
    data_variable: true,
    data_listcontents: true,
    data_itemoflist: true,
    data_itemnumoflist: true,
    data_lengthoflist: true,
    data_listcontainsitem: true,
    argument_reporter_string_number: true,
    argument_reporter_boolean: true,
    control_get_counter: true,
    math_number: true,
    math_integer: true,
    math_whole_number: true,
    math_positive_number: true,
    math_angle: true,
    text: true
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
    isSupported
};
