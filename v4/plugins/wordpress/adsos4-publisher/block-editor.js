/* AdsOS 4 Gutenberg Block Editor — MIT License */
(function (wp) {
  'use strict';
  if (!wp || !wp.blocks || !wp.element) return;
  var el = wp.element.createElement;
  var InspectorControls = wp.blockEditor ? wp.blockEditor.InspectorControls : (wp.editor && wp.editor.InspectorControls);
  var components = wp.components || {};
  var PanelBody = components.PanelBody;
  var TextControl = components.TextControl;
  var SelectControl = components.SelectControl;
  var ToggleControl = components.ToggleControl;

  var FORMAT_OPTIONS = [
    { label: 'Banner', value: 'banner' },
    { label: 'Sticky Bar', value: 'sticky_bar' },
    { label: 'Interstitial Countdown', value: 'interstitial_countdown' },
    { label: 'Rewarded Card', value: 'rewarded_card' },
    { label: 'Takeover', value: 'takeover' },
    { label: 'Native Widget', value: 'native_widget' },
    { label: 'Out-Stream Video', value: 'out_stream' },
    { label: 'Slider', value: 'slider' },
    { label: 'In-Page Push', value: 'in_page_push' },
    { label: 'Parallax', value: 'parallax' },
    { label: 'Interscroller', value: 'interscroller' },
    { label: 'Expandable', value: 'expandable' },
    { label: 'Carousel', value: 'carousel' },
    { label: 'Skin Wallpaper', value: 'skin_wallpaper' }
  ];

  wp.blocks.registerBlockType('adsos4/ad-zone', {
    edit: function (props) {
      var attrs = props.attributes || {};
      var set = props.setAttributes;
      var controls = InspectorControls && PanelBody
        ? el(
            InspectorControls,
            null,
            el(
              PanelBody,
              { title: 'AdsOS 4 Zone Settings', initialOpen: true },
              TextControl && el(TextControl, {
                label: 'Zone ID',
                value: attrs.zoneId || '',
                onChange: function (v) { set({ zoneId: v }); }
              }),
              SelectControl && el(SelectControl, {
                label: 'Format',
                value: attrs.format || 'banner',
                options: FORMAT_OPTIONS,
                onChange: function (v) { set({ format: v }); }
              }),
              TextControl && el(TextControl, {
                label: 'Width (px)',
                type: 'number',
                value: String(attrs.width || 300),
                onChange: function (v) { set({ width: parseInt(v, 10) || 300 }); }
              }),
              TextControl && el(TextControl, {
                label: 'Height (px)',
                type: 'number',
                value: String(attrs.height || 250),
                onChange: function (v) { set({ height: parseInt(v, 10) || 250 }); }
              }),
              ToggleControl && el(ToggleControl, {
                label: 'Sandbox Creative',
                checked: attrs.sandbox !== false,
                onChange: function (v) { set({ sandbox: Boolean(v) }); }
              })
            )
          )
        : null;

      return el(
        wp.element.Fragment,
        null,
        controls,
        el(
          'div',
          {
            className: 'adsos4-block-preview',
            style: {
              border: '1px dashed #64748b',
              padding: '12px',
              textAlign: 'center',
              background: '#f8fafc',
              minHeight: '64px'
            }
          },
          'AdsOS 4 Zone: ' + (attrs.zoneId || '(default)') + ' [' + (attrs.format || 'banner') + ' ' + (attrs.width || 300) + 'x' + (attrs.height || 250) + ']'
        )
      );
    },
    save: function () {
      return null;
    }
  });
})(typeof window !== 'undefined' ? window.wp : null);
