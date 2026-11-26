use super::*;
#[test]
fn preserve_special_assets() {
    for name in [
        "UT_Relic_50075_1",
        "UT_Relic_Attack",
        "cursor_up",
        "cursor_down",
        "UT_HandCard_20006_sfw",
    ] {
        assert_eq!(parse_filename(name).unwrap().canonical, name)
    }
    assert_eq!(
        parse_filename("UT_Hero_ProfilePhoto_1001")
            .unwrap()
            .section_key,
        "monster_profile"
    );
}
